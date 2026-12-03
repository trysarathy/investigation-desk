-- v1/email-access part C: one invitation that adds a person to SEVERAL organisations (live organisations and sample
-- companies), each with its own role, sent as ONE email / ONE link by a platform operator from /control/platform.
-- Runs as the schema owner. ADDITIVE ONLY: a new table, a new nullable column on org_invitations (every existing row
-- satisfies it: NULL), a new index, a new trigger and new SECURITY DEFINER entry points for clearline_provisioning. No
-- existing function, table, policy or grant changes; the runtime and jobs roles get nothing.
--
--   org_invitation_batches: the batch's token (its SHA-256 only), who created it (a platform operator) and its expiry
--     (at most 7 days). It holds NO organisation and NO email: the person and every organisation are on the ordinary
--     per-organisation org_invitations rows (batch_id), so each organisation still has its own pending invitation
--     (status, audit, revoke, the members page, and part A's sign-in acceptance all keep working). Reachable only
--     through the functions below: RLS enabled and forced with no policy, no grant to anyone.
--   A batch has no status of its own: it is "used" when none of its rows is pending any more.
--   Each row's token_sha256 (NOT NULL UNIQUE) is derived from the batch's: sha256('batch:' || batch_sha || ':' || org_id).
--     Its preimage is not a 43-character token, so a row of a batch is never accepted on its own by prov_accept_invitation.

CREATE TABLE org_invitation_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_sha256 text NOT NULL UNIQUE,
  created_by_user_id text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_invitation_batches_token_chk CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT org_invitation_batches_expiry_chk CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days')
);
--> statement-breakpoint
ALTER TABLE org_invitation_batches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE org_invitation_batches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON org_invitation_batches FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER org_invitation_batches_append_only BEFORE UPDATE OR DELETE ON org_invitation_batches FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
ALTER TABLE org_invitations ADD COLUMN batch_id uuid REFERENCES org_invitation_batches(id);
--> statement-breakpoint
CREATE INDEX org_invitations_batch_idx ON org_invitations (batch_id) WHERE batch_id IS NOT NULL;
--> statement-breakpoint
-- An invitation's batch never changes (keep_org_invitation, drizzle/0048, guards the other columns).
CREATE FUNCTION keep_org_invitation_batch() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
    RAISE EXCEPTION 'an invitation''s batch never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION keep_org_invitation_batch() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER org_invitations_keep_batch BEFORE UPDATE ON org_invitations FOR EACH ROW EXECUTE FUNCTION keep_org_invitation_batch();
--> statement-breakpoint

-- The organisations an operator may invite a person to: live organisations and sample companies (ids, names, kinds).
CREATE FUNCTION prov_platform_invite_targets() RETURNS TABLE (id uuid, slug text, name text, kind text, data_mode text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_platform_operator();
  RETURN QUERY SELECT o.id, o.slug, o.name, o.kind, o.data_mode FROM public.organizations o
  WHERE o.data_mode IN ('live', 'sample_company') ORDER BY (o.data_mode = 'sample_company') DESC, o.name, o.slug LIMIT 500;
END $$;
--> statement-breakpoint

-- One person, several organisations, one role in each. All or nothing: any invalid organisation or role refuses the whole
-- batch. An earlier pending invitation of the same person to the same organisation is revoked (as prov_insert_invitation).
CREATE FUNCTION prov_platform_invite_person(p_email text, p_orgs jsonb, p_token_sha256 text, p_expires_at timestamptz)
RETURNS TABLE (batch_id uuid, invitation_id uuid, org_id uuid, org_name text, org_kind text, data_mode text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE op text := public.prov_require_platform_operator(); e text := lower(btrim(coalesce(p_email, ''))); b uuid; el jsonb; o public.organizations%ROWTYPE;
  r text; oid_text text; inv uuid; prior int; n int; seen uuid[] := '{}';
BEGIN
  IF e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(e) > 254 THEN PERFORM public.prov_invalid('not an email address'); END IF;
  IF coalesce(p_token_sha256, '') !~ '^[0-9a-f]{64}$' THEN PERFORM public.prov_invalid('token'); END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '7 days' THEN PERFORM public.prov_invalid('an invitation expires within 7 days'); END IF;
  IF jsonb_typeof(p_orgs) IS DISTINCT FROM 'array' THEN PERFORM public.prov_invalid('organisations is a list'); END IF;
  n := jsonb_array_length(p_orgs);
  IF n < 1 OR n > 50 THEN PERFORM public.prov_invalid('choose between 1 and 50 organisations'); END IF;
  INSERT INTO public.org_invitation_batches (token_sha256, created_by_user_id, expires_at) VALUES (p_token_sha256, op, p_expires_at) RETURNING id INTO b;
  FOR el IN SELECT value FROM jsonb_array_elements(p_orgs) LOOP
    oid_text := el ->> 'org_id';
    r := el ->> 'role';
    IF jsonb_typeof(el) IS DISTINCT FROM 'object' OR coalesce(oid_text, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM public.prov_invalid('each organisation is {org_id, role}');
    END IF;
    SELECT * INTO o FROM public.organizations x WHERE x.id = oid_text::uuid;
    IF NOT FOUND OR o.data_mode NOT IN ('live', 'sample_company') THEN PERFORM public.prov_invalid('no such live organisation or sample company'); END IF;
    IF o.id = ANY (seen) THEN PERFORM public.prov_invalid(format('%s is listed twice', o.name)); END IF;
    seen := seen || o.id;
    IF o.kind = 'provider' AND coalesce(r, '') NOT IN ('provider_admin', 'provider_ops') THEN
      PERFORM public.prov_invalid(format('a role in %s (a provider) is Provider Admin or Provider Ops', o.name));
    ELSIF o.kind <> 'provider' AND coalesce(r, '') NOT IN ('admin', 'payment_ops', 'finance', 'approver', 'viewer') THEN
      PERFORM public.prov_invalid(format('a role in %s (a merchant) is one of admin, payment_ops, finance, approver, viewer', o.name));
    END IF;
    IF EXISTS (SELECT 1 FROM public.organization_memberships m JOIN public.users x ON x.id = m.user_id
               WHERE m.org_id = o.id AND x.email = e AND m.revoked_at IS NULL) THEN
      PERFORM public.prov_invalid(format('that person is already a member of %s; untick it', o.name));
    END IF;
    UPDATE public.org_invitations SET status = 'revoked', closed_at = now() WHERE org_invitations.org_id = o.id AND email = e AND status = 'pending';
    GET DIAGNOSTICS prior = ROW_COUNT;
    INSERT INTO public.org_invitations (org_id, email, role, token_sha256, invited_by, invited_via, expires_at, batch_id)
    VALUES (o.id, e, r, encode(sha256(convert_to('batch:' || p_token_sha256 || ':' || o.id::text, 'UTF8')), 'hex'), op, 'platform', p_expires_at, b)
    RETURNING id INTO inv;
    PERFORM public.prov_audit(o.id, 'invitation_created', 'invitation', inv::text,
      format('Invitation %s created for the %s role, one of %s organisation(s) in one invitation from the platform console%s', inv, r, n, CASE WHEN prior > 0 THEN ' (replaces an earlier pending one)' ELSE '' END),
      jsonb_build_object('invitationId', inv, 'role', r, 'via', 'platform', 'replaced', prior, 'batchId', b, 'organisations', n));
    RETURN QUERY SELECT b, inv, o.id, o.name, o.kind, o.data_mode, r;
  END LOOP;
END $$;
--> statement-breakpoint

-- Accept every still-pending row of a batch, with exactly the effects and audit of prov_accept_invitation (drizzle/0049)
-- for each. Unknown, expired, used or wholly revoked: the same refusal as a single invitation.
CREATE FUNCTION prov_accept_invitation_batch(p_token_sha256 text, p_user_id text, p_name text, p_password_hash text)
RETURNS TABLE (org_slug text, org_name text, org_kind text, data_mode text, role text, existing_user boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE bt public.org_invitation_batches%ROWTYPE; inv public.org_invitations%ROWTYPE; e text; uid text; existed boolean;
BEGIN
  SELECT * INTO bt FROM public.org_invitation_batches WHERE token_sha256 = p_token_sha256 FOR UPDATE;
  IF NOT FOUND OR bt.expires_at <= now() THEN
    PERFORM public.prov_refuse('this invitation link is not valid (it was used, replaced, revoked or has expired)');
  END IF;
  PERFORM 1 FROM public.org_invitations i WHERE i.batch_id = bt.id AND i.status = 'pending' AND i.expires_at > now() FOR UPDATE;
  SELECT min(i.email) INTO e FROM public.org_invitations i WHERE i.batch_id = bt.id AND i.status = 'pending' AND i.expires_at > now();
  IF e IS NULL THEN
    PERFORM public.prov_refuse('this invitation link is not valid (it was used, replaced, revoked or has expired)');
  END IF;
  SELECT id INTO uid FROM public.users WHERE email = e;
  existed := uid IS NOT NULL;
  IF NOT existed THEN
    IF p_user_id !~ '^[0-9a-f-]{36}$' THEN PERFORM public.prov_invalid('user id'); END IF;
    IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 200 THEN PERFORM public.prov_invalid('a new account needs your name (1–200 characters)'); END IF;
    IF coalesce(p_password_hash, '') !~ '^[0-9a-f]{32}:[0-9a-f]{128}$' THEN PERFORM public.prov_invalid('a new account needs a password'); END IF;
    INSERT INTO public.users (id, name, email, email_verified) VALUES (p_user_id, btrim(p_name), e, true);
    INSERT INTO public.accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
    VALUES (gen_random_uuid()::text, p_user_id, 'credential', p_user_id, p_password_hash, now(), now());
    uid := p_user_id;
  END IF;
  FOR inv IN SELECT * FROM public.org_invitations i WHERE i.batch_id = bt.id AND i.status = 'pending' AND i.expires_at > now() ORDER BY i.created_at, i.id LOOP
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (inv.org_id, uid, inv.role)
    ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role, revoked_at = NULL;
    UPDATE public.org_invitations SET status = 'accepted', closed_at = now(), accepted_user_id = uid WHERE id = inv.id;
    INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
    VALUES (inv.org_id, 'server', uid, 'invitation_accepted', 'invitation', inv.id::text,
      format('Invitation %s accepted: user %s joined with the %s role%s (provisioning role)', inv.id, uid, inv.role, CASE WHEN existed THEN ' (existing account)' ELSE '' END), now(),
      jsonb_build_object('invitationId', inv.id, 'userId', uid, 'role', inv.role, 'existingUser', existed, 'batchId', bt.id));
    RETURN QUERY SELECT o.slug, o.name, o.kind, o.data_mode, inv.role, existed FROM public.organizations o WHERE o.id = inv.org_id;
  END LOOP;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_platform_invite_targets(), prov_platform_invite_person(text, jsonb, text, timestamptz), prov_accept_invitation_batch(text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_platform_invite_targets(), prov_platform_invite_person(text, jsonb, text, timestamptz), prov_accept_invitation_batch(text, text, text, text) TO clearline_provisioning;
