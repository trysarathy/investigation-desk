-- feat/sample-builder-service-account (founder decision, 16 Dec 2026): the sample company is built by a NAMED SERVICE
-- ACCOUNT, not by the operator who created it. Before this, the server-side driver (drizzle/0109) stepped each company
-- as its creator, so the audit trail recorded a person doing work no person did, and the build stopped (ACCESS_DENIED)
-- if that person stopped being a platform operator. Runs as the schema owner.
--
--  * service_accounts: Clearline's own non-human identities, one row each, with the one job it may do (purpose) and
--    a revoked_at to switch it off. No login has any grant on it; only the SECURITY DEFINER functions below read it.
--  * The sample company builder: users.id 'svc-sample-company-builder', named "Clearline sample company builder
--    (service account)". It can never sign in: it has no accounts row (no password, no social login) and its address
--    is an .invalid one, which the sign-in refuses (the same two guards as the fictional people, drizzle/0098). It is
--    NOT a platform operator and gets no console: it passes only the check of the three prov_sample_* functions the
--    build calls (lease, people, progress) and nothing else.
--  * Admin only while building: a trigger adds it as Admin of a sample company when the company is created and revokes
--    that membership when the company finishes (or is retired). The build's setup steps need an Admin of the company
--    (prov_admin_org, drizzle/0049); the fictional Finance and Approver still do their own steps. Companies unfinished
--    at deploy get the membership here (backfill).
--  * People stay accountable for what people decide: prov_sample_create keeps the operator as the creator (created_by),
--    and a reset's retirement is recorded as that operator's (retired_by, granted_by of moved scopes). The console's
--    "Continue building" checks the operator first (the app), then the step runs as the service account.
--  * The service account is never counted as a real member and never moved to a replacement company on a reset.
--  * sample_builder_ensure() re-creates the user and service_accounts rows when missing (a test reset truncates users),
--    and does nothing when the account was revoked.
-- Trust boundary (unchanged): app.user_id is set by the app on the provisioning login, as for every prov_* function.
-- ADDITIVE except four CREATE OR REPLACE of drizzle/0098 functions, each changed only where marked "0111".

CREATE TABLE service_accounts (
  user_id text PRIMARY KEY REFERENCES users(id),
  purpose text NOT NULL CHECK (purpose IN ('sample_company_build')),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  revoked_at timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE service_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE service_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON service_accounts FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION sample_builder_ensure() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE id text := 'svc-sample-company-builder';
BEGIN
  INSERT INTO public.users (id, name, email, email_verified)
    VALUES (id, 'Clearline sample company builder (service account)', 'sample-company-builder@service.invalid', false) ON CONFLICT DO NOTHING;
  INSERT INTO public.service_accounts (user_id, purpose) VALUES (id, 'sample_company_build') ON CONFLICT DO NOTHING;
  RETURN id;
END $$;
--> statement-breakpoint
-- The acting user may step a sample company's build: an active platform operator (the console), or the active sample
-- company builder service account (the server-side driver). Returns that user's id.
CREATE FUNCTION prov_require_sample_builder() RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u text := public.app_user_id();
BEGIN
  IF u IS NOT NULL AND EXISTS (SELECT 1 FROM public.service_accounts WHERE user_id = u AND purpose = 'sample_company_build' AND revoked_at IS NULL) THEN
    RETURN u;
  END IF;
  RETURN public.prov_require_platform_operator();
END $$;
--> statement-breakpoint
CREATE FUNCTION sample_builder_membership() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE svc text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    svc := public.sample_builder_ensure();
    IF EXISTS (SELECT 1 FROM public.service_accounts WHERE user_id = svc AND revoked_at IS NULL) THEN
      INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (NEW.org_id, svc, 'admin')
        ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'admin', revoked_at = NULL;
      PERFORM public.prov_audit(NEW.org_id, 'sample_builder_added', 'organization', NEW.org_id::text,
        'The sample company builder (service account) is Admin of this company while it is built; removed when it finishes',
        jsonb_build_object('serviceAccount', svc));
    END IF;
  ELSIF (NEW.finished_at IS NOT NULL AND OLD.finished_at IS NULL) OR (NEW.retired_at IS NOT NULL AND OLD.retired_at IS NULL) THEN
    UPDATE public.organization_memberships m SET revoked_at = now()
      WHERE m.org_id = NEW.org_id AND m.revoked_at IS NULL AND m.user_id IN (SELECT user_id FROM public.service_accounts);
    IF FOUND THEN
      PERFORM public.prov_audit(NEW.org_id, 'sample_builder_removed', 'organization', NEW.org_id::text,
        CASE WHEN NEW.retired_at IS NOT NULL AND OLD.retired_at IS NULL THEN 'The sample company was retired: the sample company builder (service account) is no longer its Admin'
          ELSE 'The sample company is built: the sample company builder (service account) is no longer its Admin' END, '{}'::jsonb);
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sample_builder_ensure(), prov_require_sample_builder(), sample_builder_membership() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER sample_companies_builder_added AFTER INSERT ON sample_companies FOR EACH ROW EXECUTE FUNCTION sample_builder_membership();
--> statement-breakpoint
CREATE TRIGGER sample_companies_builder_removed AFTER UPDATE OF finished_at, retired_at ON sample_companies FOR EACH ROW EXECUTE FUNCTION sample_builder_membership();
--> statement-breakpoint
-- backfill: a sample company still being built when this deploys gets the service account as Admin
DO $$
DECLARE svc text := public.sample_builder_ensure();
BEGIN
  INSERT INTO public.organization_memberships (org_id, user_id, role)
    SELECT s.org_id, svc, 'admin' FROM public.sample_companies s WHERE s.finished_at IS NULL AND s.retired_at IS NULL
    ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'admin', revoked_at = NULL;
END $$;
--> statement-breakpoint
-- drizzle/0098's prov_sample_companies: real_members leaves service accounts out (0111)
CREATE OR REPLACE FUNCTION prov_sample_companies() RETURNS TABLE (org_id uuid, slug text, name text, code text, created_at timestamptz, units_done integer, units_total integer,
  finished_at timestamptz, replaces uuid, retired_at timestamptz, replaced_by uuid, real_members integer, operator_is_admin boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE op text := public.prov_require_platform_operator();
BEGIN
  RETURN QUERY SELECT s.org_id, o.slug, o.name, s.code, s.created_at, s.units_done, s.units_total, s.finished_at, s.replaces, s.retired_at, s.replaced_by,
    (SELECT count(*)::int FROM public.organization_memberships m JOIN public.users u ON u.id = m.user_id
      WHERE m.org_id = s.org_id AND m.revoked_at IS NULL AND u.email NOT LIKE '%@sample-company.invalid'
        AND NOT EXISTS (SELECT 1 FROM public.service_accounts sa WHERE sa.user_id = m.user_id)), -- 0111
    EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.org_id = s.org_id AND m.user_id = op AND m.role = 'admin' AND m.revoked_at IS NULL)
  FROM public.sample_companies s JOIN public.organizations o ON o.id = s.org_id
  WHERE o.data_mode = 'sample_company' ORDER BY s.created_at DESC LIMIT 50;
END $$;
--> statement-breakpoint
-- drizzle/0098's prov_sample_people: the builder may call it (0111)
CREATE OR REPLACE FUNCTION prov_sample_people(p_org uuid) RETURNS TABLE (user_id text, name text, email text, role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_sample_builder(); -- 0111
  IF NOT public.is_sample_company(p_org) THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  RETURN QUERY SELECT u.id, u.name, u.email, m.role FROM public.organization_memberships m JOIN public.users u ON u.id = m.user_id
    WHERE m.org_id = p_org AND m.revoked_at IS NULL AND u.email LIKE '%@sample-company.invalid' ORDER BY m.role, u.email;
END $$;
--> statement-breakpoint
-- drizzle/0098's prov_sample_lease: the builder may call it (0111)
CREATE OR REPLACE FUNCTION prov_sample_lease(p_org uuid, p_seconds integer) RETURNS TABLE (units_done integer, units_total integer, finished boolean, leased boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE s public.sample_companies%ROWTYPE; got boolean := false;
BEGIN
  PERFORM public.prov_require_sample_builder(); -- 0111
  IF p_seconds IS NULL OR p_seconds NOT BETWEEN 5 AND 120 THEN PERFORM public.prov_invalid('a lease is 5–120 seconds'); END IF;
  SELECT * INTO s FROM public.sample_companies WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  IF s.retired_at IS NOT NULL THEN PERFORM public.prov_invalid('this sample company was retired'); END IF;
  IF s.finished_at IS NULL AND (s.lease_until IS NULL OR s.lease_until < now()) THEN
    UPDATE public.sample_companies SET lease_until = now() + make_interval(secs => p_seconds) WHERE org_id = p_org;
    got := true;
  END IF;
  RETURN QUERY SELECT s.units_done, s.units_total, s.finished_at IS NOT NULL, got;
END $$;
--> statement-breakpoint
-- drizzle/0098's prov_sample_progress: the builder may call it, a reset never moves a service account, and the old company
-- is recorded as retired by the operator who asked for the reset (the replacement's created_by), not by whoever ran the
-- last step (0111)
CREATE OR REPLACE FUNCTION prov_sample_progress(p_org uuid, p_units_done integer) RETURNS TABLE (units_done integer, units_total integer, finished boolean, moved integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE op text; s public.sample_companies%ROWTYPE; d int; mv int := 0; m record;
BEGIN
  PERFORM public.prov_require_sample_builder(); -- 0111
  SELECT * INTO s FROM public.sample_companies WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  op := s.created_by; -- 0111: the operator who created this company (for a reset: who asked for it)
  IF s.retired_at IS NOT NULL THEN PERFORM public.prov_invalid('this sample company was retired'); END IF;
  IF p_units_done IS NULL OR p_units_done < 0 OR p_units_done > s.units_total THEN PERFORM public.prov_invalid('units done'); END IF;
  d := greatest(s.units_done, p_units_done);
  UPDATE public.sample_companies SET units_done = d, lease_until = NULL,
    finished_at = CASE WHEN d = s.units_total THEN coalesce(finished_at, now()) ELSE finished_at END WHERE org_id = p_org;
  IF d = s.units_total AND s.finished_at IS NULL THEN
    PERFORM public.prov_audit(p_org, 'sample_company_finished', 'organization', p_org::text, format('Sample company %s finished (%s steps)', s.code, s.units_total),
      jsonb_build_object('code', s.code, 'unitsTotal', s.units_total));
    IF s.replaces IS NOT NULL THEN
      FOR m IN SELECT x.user_id, x.role, x.entity_scoped FROM public.organization_memberships x JOIN public.users u ON u.id = x.user_id
               WHERE x.org_id = s.replaces AND x.revoked_at IS NULL AND u.email NOT LIKE '%@sample-company.invalid'
                 AND NOT EXISTS (SELECT 1 FROM public.service_accounts sa WHERE sa.user_id = x.user_id) -- 0111
               FOR UPDATE OF x LOOP
        INSERT INTO public.organization_memberships (org_id, user_id, role, entity_scoped) VALUES (p_org, m.user_id, m.role, m.entity_scoped)
          ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role, entity_scoped = EXCLUDED.entity_scoped, revoked_at = NULL;
        IF m.entity_scoped THEN
          INSERT INTO public.membership_entity_scopes (org_id, user_id, entity_id, granted_by)
            SELECT p_org, sc.user_id, sc.entity_id, op FROM public.membership_entity_scopes sc
            WHERE sc.org_id = s.replaces AND sc.user_id = m.user_id AND EXISTS (SELECT 1 FROM public.merchant_entities me WHERE me.org_id = p_org AND me.id = sc.entity_id)
            ON CONFLICT DO NOTHING;
        END IF;
        UPDATE public.organization_memberships SET revoked_at = now() WHERE org_id = s.replaces AND user_id = m.user_id AND revoked_at IS NULL;
        mv := mv + 1;
      END LOOP;
      UPDATE public.sample_companies SET retired_at = now(), retired_by = op, replaced_by = p_org WHERE org_id = s.replaces;
      PERFORM public.prov_audit(s.replaces, 'sample_company_retired', 'organization', s.replaces::text,
        format('Sample company retired by a reset: %s real member(s) moved to %s with the same roles; nothing deleted', mv, p_org),
        jsonb_build_object('replacedBy', p_org, 'moved', mv, 'operatorUserId', op));
      PERFORM public.prov_audit(p_org, 'sample_company_members_moved', 'organization', p_org::text,
        format('Reset: %s real member(s) moved here from %s with the same roles', mv, s.replaces), jsonb_build_object('from', s.replaces, 'moved', mv));
    END IF;
  END IF;
  RETURN QUERY SELECT d, s.units_total, d = s.units_total, mv;
END $$;
