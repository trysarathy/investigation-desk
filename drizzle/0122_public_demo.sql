-- v4 founder priority P1 (21 Dec 2026): the PUBLIC DEMO. A visitor with no account opens the current sample company
-- (drizzle/0098, "Sample · fictional data") read only. Runs as the schema owner. ADDITIVE, except that the purpose check of
-- service_accounts (drizzle/0111) learns one more purpose.
--
--  * 'svc-demo-visitor' is a named service account shared by every visitor: no accounts row and an .invalid address (it
--    can never sign in), and never a platform operator. revoked_at on its service_accounts row switches the demo off.
--  * prov_public_demo_open() (clearline_provisioning only) makes it a Viewer of the CURRENT sample company (finished, not
--    retired) and of nothing else, and returns that company's slug; no row when there is none or the account is revoked.
--    It takes no argument, so no caller can name an organisation. A retired sample company loses it (0111's trigger).
--  * Real people are Viewers or Admins of the same sample company (self sign-up, the operator). A visitor never sees them:
--    RESTRICTIVE policies hide their memberships, every audit row that is about a person or an invitation or was made by a
--    real person, and every row of any organisation table that names a real person as its author, owner or approver (their
--    uploads, notes, signatures, schedules, exceptions). For any other user these policies are true, so nothing changes.
--  * The app also runs every transaction of this user READ ONLY (src/server/tenant.ts), so PostgreSQL refuses any write.
ALTER TABLE service_accounts DROP CONSTRAINT service_accounts_purpose_check;
--> statement-breakpoint
ALTER TABLE service_accounts ADD CONSTRAINT service_accounts_purpose_check CHECK (purpose IN ('sample_company_build', 'public_demo'));
--> statement-breakpoint
CREATE FUNCTION prov_public_demo_open() RETURNS TABLE (org_slug text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := 'svc-demo-visitor'; o uuid; s text;
BEGIN
  SELECT c.org_id, x.slug INTO o, s FROM public.sample_companies c JOIN public.organizations x ON x.id = c.org_id
    WHERE c.finished_at IS NOT NULL AND c.retired_at IS NULL AND x.data_mode = 'sample_company' ORDER BY c.finished_at DESC LIMIT 1;
  IF o IS NULL THEN RETURN; END IF;
  INSERT INTO public.users (id, name, email, email_verified) VALUES (v, 'Demo visitor', 'demo-visitor@service.invalid', false) ON CONFLICT DO NOTHING;
  INSERT INTO public.service_accounts (user_id, purpose) VALUES (v, 'public_demo') ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.service_accounts WHERE user_id = v AND purpose = 'public_demo' AND revoked_at IS NULL) THEN RETURN; END IF;
  UPDATE public.organization_memberships SET revoked_at = now() WHERE user_id = v AND org_id <> o AND revoked_at IS NULL;
  IF NOT EXISTS (SELECT 1 FROM public.organization_memberships WHERE org_id = o AND user_id = v AND role = 'viewer' AND revoked_at IS NULL) THEN
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (o, v, 'viewer')
      ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'viewer', entity_scoped = false, revoked_at = NULL;
    PERFORM public.prov_audit(o, 'public_demo_opened', 'user', v, 'The public demo visitor (service account, read only) is a Viewer of this sample company', '{}'::jsonb);
  END IF;
  RETURN QUERY SELECT s;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_public_demo_open() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_public_demo_open() TO clearline_provisioning;
--> statement-breakpoint
-- What the demo visitor may see of a person: the sample company's fictional people and Clearline's service accounts
-- (sign-in and sign-up refuse every .invalid address, so no real person can hold one).
CREATE FUNCTION public_demo_may_see(p_user text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_user IS NULL OR EXISTS (SELECT 1 FROM public.users WHERE id = p_user AND (email LIKE '%@sample-company.invalid' OR email LIKE '%@service.invalid'))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_demo_may_see(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_demo_may_see(text) TO clearline_app;
--> statement-breakpoint
CREATE POLICY public_demo_people ON organization_memberships AS RESTRICTIVE FOR SELECT TO clearline_app
  USING ((SELECT app_user_id()) IS DISTINCT FROM 'svc-demo-visitor' OR public_demo_may_see(user_id));
--> statement-breakpoint
CREATE POLICY public_demo_audit ON audit_events AS RESTRICTIVE FOR SELECT TO clearline_app
  USING ((SELECT app_user_id()) IS DISTINCT FROM 'svc-demo-visitor'
    OR (coalesce(entity_type, '') <> 'user' AND coalesce(entity_type, '') || ' ' || action !~ '(invit|member|auditor|sign_?up)' AND public_demo_may_see(actor_user_id)));
--> statement-breakpoint
-- One policy per organisation table with a foreign key to users: every such column must be somebody the visitor may see.
-- Left out: organization_memberships (above; invited_by is shown nowhere to a Viewer) and five settings tables that hold no
-- content and no name, only the opaque id of who last saved them, and that the pages need to work.
-- tests/control/public-demo.test.ts fails when a later table with such a column has no public_demo policy.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS tbl, string_agg(DISTINCT format('public_demo_may_see(%I)', a.attname), ' AND ') AS seen
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY (k.conkey)
    WHERE k.contype = 'f' AND k.confrelid = 'public.users'::regclass AND c.relrowsecurity AND NOT c.relispartition
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.oid AND x.attname = 'org_id' AND NOT x.attisdropped)
      AND c.relname NOT IN ('organization_memberships', 'sample_companies', 'merchant_onboarding', 'merchant_data_settings', 'org_security_settings', 'org_setup_steps')
    GROUP BY c.oid
  LOOP
    EXECUTE format('CREATE POLICY public_demo_authors ON %s AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_user_id()) IS DISTINCT FROM %L OR (%s))', r.tbl, 'svc-demo-visitor', r.seen);
  END LOOP;
END $$;
