-- v1/email-access Part A: passwordless sign-in (Sign in with Google, Email me a sign-in code). Runs as the schema owner.
-- ADDITIVE ONLY: two new SECURITY DEFINER entry points for clearline_provisioning; no existing function, table, policy
-- or grant changes (prov_accept_invitation stays exactly as drizzle/0049 made it), and the runtime role gets nothing.
--
--   prov_signin_eligible(email) → boolean: may this address sign in without a password? Yes when it has a pending,
--     unexpired invitation, OR it belongs to a user with at least one active membership, OR to an active platform
--     operator. Never for an address ending in ".invalid" (the sample company's fictional people, Part B). Invite-only:
--     there is no self sign-up. The server calls it before sending a sign-in code and before every passwordless
--     session (src/server/passwordless.ts); its answer is never shown to the person (the page answers the same).
--   prov_accept_pending_invitations(user_id) → integer: after a passwordless sign-in, every pending, unexpired
--     invitation for that user's address is accepted, with the same effects and audit row as prov_accept_invitation
--     (membership upserted ON CONFLICT (org_id, user_id), invitation closed as accepted, one audit_events row each).
--     Only for the user of this transaction (app.user_id must be that user): the server sets it after the code or
--     Google proved the address. No account row and no password is ever created here.

CREATE FUNCTION prov_signin_eligible(p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN x.e IS NULL OR x.e = '' OR length(x.e) > 254 OR x.e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR x.e ~ '\.invalid$' THEN false
    ELSE EXISTS (SELECT 1 FROM public.org_invitations i WHERE i.email = x.e AND i.status = 'pending' AND i.expires_at > now())
      OR EXISTS (SELECT 1 FROM public.users u JOIN public.organization_memberships m ON m.user_id = u.id
                 WHERE lower(u.email) = x.e AND m.revoked_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.users u JOIN public.platform_operators p ON p.user_id = u.id
                 WHERE lower(u.email) = x.e AND p.revoked_at IS NULL)
  END
  FROM (SELECT lower(btrim(p_email)) AS e) x
$$;
--> statement-breakpoint
CREATE FUNCTION prov_accept_pending_invitations(p_user_id text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid text := public.app_user_id(); e text; inv public.org_invitations%ROWTYPE; n int := 0;
BEGIN
  IF uid IS NULL OR p_user_id IS NULL OR uid <> p_user_id THEN PERFORM public.prov_refuse('only for the signed-in user of this transaction'); END IF;
  SELECT lower(u.email) INTO e FROM public.users u WHERE u.id = p_user_id;
  IF e IS NULL THEN PERFORM public.prov_invalid('no such user'); END IF;
  IF e ~ '\.invalid$' THEN PERFORM public.prov_refuse('this address cannot sign in'); END IF;
  FOR inv IN SELECT * FROM public.org_invitations i WHERE i.email = e AND i.status = 'pending' AND i.expires_at > now() ORDER BY i.created_at, i.id FOR UPDATE LOOP
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (inv.org_id, uid, inv.role)
    ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role, revoked_at = NULL;
    UPDATE public.org_invitations SET status = 'accepted', closed_at = now(), accepted_user_id = uid WHERE id = inv.id;
    INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
    VALUES (inv.org_id, 'server', uid, 'invitation_accepted', 'invitation', inv.id::text,
      format('Invitation %s accepted: user %s joined with the %s role (passwordless sign-in, provisioning role)', inv.id, uid, inv.role), now(),
      jsonb_build_object('invitationId', inv.id, 'userId', uid, 'role', inv.role, 'via', 'passwordless_sign_in'));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_signin_eligible(text), prov_accept_pending_invitations(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_signin_eligible(text), prov_accept_pending_invitations(text) TO clearline_provisioning;
