-- v1/email-access part B: the SAMPLE COMPANY (organizations.data_mode 'sample_company', drizzle/0095), created by a
-- platform operator from /control/platform and filled with a fictional 30-day world through the app's normal services.
-- Runs as the schema owner. ADDITIVE ONLY: one new table, new functions and triggers, new grants and policies; no
-- existing table, column, function, policy or grant changes.
--
--  * sample_companies: one row per sample company: its short code, who created it, the build's progress (units done of
--    units total; the console drives the build in short steps), when it finished, and when it was retired (a reset
--    retires the old one: its real people's memberships move to the new one; nothing is deleted). Members of the
--    sample company may READ their own row (the merchant shell shows "still being prepared"); nobody but the prov_*
--    functions below writes it (no INSERT/UPDATE/DELETE grant to any login).
--  * prov_sample_* (SECURITY DEFINER, clearline_provisioning only): each re-checks that the acting user is an active
--    platform operator (prov_require_platform_operator, drizzle/0049). They create the organisation (kind merchant,
--    data mode 'sample_company', fictional, never linked to a provider), its FICTIONAL people (users with emails
--    @sample-company.invalid and NO accounts row: they can never sign in) and their memberships, add the operator as
--    its Admin, record the build's progress, list sample companies, and move the real people's memberships on a reset.
--    Every write is audited in the sample company.
--  * Isolation from the integrity of live organisations: a sample company never gets a daily Merkle root (a trigger
--    refuses the insert, whoever writes it), the worker's list of pending days leaves sample companies out
--    (merkle_days_pending_live, which the worker calls instead of merkle_days_pending), and no approval statement of a
--    sample company may carry a signature (a trigger refuses it): fictional data is never signed with the Clearline key.

CREATE TABLE sample_companies (
  org_id uuid PRIMARY KEY REFERENCES organizations(id),
  code text NOT NULL,
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  units_done integer NOT NULL DEFAULT 0,
  units_total integer NOT NULL,
  lease_until timestamp with time zone,
  finished_at timestamp with time zone,
  replaces uuid REFERENCES organizations(id),
  retired_at timestamp with time zone,
  retired_by text REFERENCES users(id),
  replaced_by uuid REFERENCES organizations(id),
  CONSTRAINT sample_companies_code_chk CHECK (code ~ '^[a-z0-9]{4,12}$'),
  CONSTRAINT sample_companies_units_chk CHECK (units_total > 0 AND units_done BETWEEN 0 AND units_total)
);
--> statement-breakpoint
CREATE UNIQUE INDEX sample_companies_code_uq ON sample_companies (code);
--> statement-breakpoint
ALTER TABLE sample_companies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sample_companies FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON sample_companies FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON sample_companies FOR SELECT TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
GRANT SELECT ON sample_companies TO clearline_app;
--> statement-breakpoint
-- the Auditor policies every organisation table carries (drizzle/0078): an Auditor reads none of it and writes nothing
CREATE POLICY auditor_read ON sample_companies AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON sample_companies AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON sample_companies AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON sample_companies AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint

-- Whether an organisation is a sample company (any caller; reveals one boolean about an id it already holds).
CREATE FUNCTION is_sample_company(p_org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org AND data_mode = 'sample_company')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION is_sample_company(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION is_sample_company(uuid) TO clearline_app, clearline_jobs;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Integrity: no daily root and no signed statement for a sample company
-- ---------------------------------------------------------------------------------------------------------------

CREATE FUNCTION sample_company_no_daily_root() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.is_sample_company(NEW.org_id) THEN
    RAISE EXCEPTION 'a sample company (Sample · fictional data) has no daily Merkle root' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER daily_merkle_roots_not_sample BEFORE INSERT ON daily_merkle_roots FOR EACH ROW EXECUTE FUNCTION sample_company_no_daily_root();
--> statement-breakpoint
CREATE FUNCTION sample_company_unsigned_statement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.signature IS NOT NULL AND public.is_sample_company(NEW.org_id) THEN
    RAISE EXCEPTION 'a sample company''s statements are never signed (Sample · fictional data — not signed)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER approval_statements_not_signed_sample BEFORE INSERT ON approval_statements FOR EACH ROW EXECUTE FUNCTION sample_company_unsigned_statement();
--> statement-breakpoint
-- trigger functions only: nobody calls them directly
REVOKE ALL ON FUNCTION sample_company_no_daily_root(), sample_company_unsigned_statement() FROM PUBLIC;
--> statement-breakpoint
-- The worker's list of pending (organisation, day) without sample companies (merkle_days_pending, drizzle/0093, unchanged).
CREATE FUNCTION merkle_days_pending_live(p_from date, p_to date) RETURNS TABLE (org_id uuid, day date, leaf_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.org_id, p.day, p.leaf_count FROM public.merkle_days_pending(p_from, p_to) p WHERE NOT public.is_sample_company(p.org_id) ORDER BY p.day, p.org_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION merkle_days_pending_live(date, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION merkle_days_pending_live(date, date) TO clearline_jobs;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Platform console: create, list, progress, reset (platform operators only)
-- ---------------------------------------------------------------------------------------------------------------

-- A new sample company, empty: the organisation, its engine state, its fictional people (no accounts row: they can
-- never sign in) and the operator as its Admin. `p_people` is [{"local": "finance", "name": "…", "role": "finance"}, …].
-- `p_replaces` names the sample company a reset replaces (its people move over when this one is finished).
CREATE FUNCTION prov_sample_create(p_code text, p_name text, p_timezone text, p_engine_state jsonb, p_people jsonb, p_units_total integer, p_replaces uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE op text := public.prov_require_platform_operator(); o uuid; p jsonb; uid text; e text; n int := 0;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[a-z0-9]{4,12}$' THEN PERFORM public.prov_invalid('a sample company code is 4–12 lower-case letters or digits'); END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 200 THEN PERFORM public.prov_invalid('a name is 1–200 characters'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN PERFORM public.prov_invalid('not an IANA time zone'); END IF;
  IF jsonb_typeof(p_engine_state) IS DISTINCT FROM 'object' THEN PERFORM public.prov_invalid('engine state is an object'); END IF;
  IF jsonb_typeof(p_people) IS DISTINCT FROM 'array' OR jsonb_array_length(p_people) NOT BETWEEN 1 AND 10 THEN PERFORM public.prov_invalid('1–10 fictional people'); END IF;
  IF p_units_total IS NULL OR p_units_total NOT BETWEEN 1 AND 10000 THEN PERFORM public.prov_invalid('units total'); END IF;
  -- one sample company at a time (plus, during a reset, its replacement)
  PERFORM pg_advisory_xact_lock(hashtext('clearline|sample_companies'));
  IF p_replaces IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.sample_companies WHERE retired_at IS NULL) THEN PERFORM public.prov_invalid('a sample company already exists; reset it instead'); END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.sample_companies WHERE org_id = p_replaces AND retired_at IS NULL AND finished_at IS NOT NULL) THEN
      PERFORM public.prov_invalid('only a finished, current sample company can be reset');
    END IF;
    IF EXISTS (SELECT 1 FROM public.sample_companies WHERE replaces = p_replaces AND retired_at IS NULL) THEN PERFORM public.prov_invalid('a reset of this sample company is already being prepared'); END IF;
  END IF;
  INSERT INTO public.organizations (slug, name, timezone, fictional, kind, provider_org_id, data_mode)
  VALUES ('sample-fictional-' || p_code, btrim(p_name), p_timezone, true, 'merchant', NULL, 'sample_company') RETURNING id INTO o;
  INSERT INTO public.org_engine_state (org_id, version, state) VALUES (o, 1, p_engine_state);
  FOR p IN SELECT * FROM jsonb_array_elements(p_people) LOOP
    IF coalesce(p->>'local', '') !~ '^[a-z]{2,20}$' THEN PERFORM public.prov_invalid('a fictional person''s local part'); END IF;
    IF p->>'role' NOT IN ('payment_ops', 'finance', 'approver', 'viewer') THEN PERFORM public.prov_invalid('a fictional person''s role'); END IF;
    IF length(btrim(coalesce(p->>'name', ''))) NOT BETWEEN 1 AND 200 OR p->>'name' NOT LIKE '%(fictional)%' THEN PERFORM public.prov_invalid('a fictional person''s name says "(fictional)"'); END IF;
    e := (p->>'local') || '-' || p_code || '@sample-company.invalid';
    uid := gen_random_uuid()::text;
    -- a user with no accounts row: no password, no social login; the sign-in also refuses every .invalid address
    INSERT INTO public.users (id, name, email, email_verified) VALUES (uid, btrim(p->>'name'), e, false);
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (o, uid, p->>'role');
    n := n + 1;
  END LOOP;
  INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (o, op, 'admin');
  INSERT INTO public.sample_companies (org_id, code, created_by, units_total, replaces) VALUES (o, p_code, op, p_units_total, p_replaces);
  PERFORM public.prov_audit(o, 'sample_company_created', 'organization', o::text,
    format('Sample company %s created from the platform console (Sample · fictional data): %s fictional people, the operator as Admin%s', p_code, n,
      CASE WHEN p_replaces IS NULL THEN '' ELSE format(', replacing %s', p_replaces) END),
    jsonb_build_object('code', p_code, 'fictionalPeople', n, 'operatorUserId', op, 'replaces', p_replaces, 'unitsTotal', p_units_total));
  RETURN o;
END $$;
--> statement-breakpoint
-- What the console shows: every sample company (retired ones too), with progress and counts. No data of any organisation.
CREATE FUNCTION prov_sample_companies() RETURNS TABLE (org_id uuid, slug text, name text, code text, created_at timestamptz, units_done integer, units_total integer,
  finished_at timestamptz, replaces uuid, retired_at timestamptz, replaced_by uuid, real_members integer, operator_is_admin boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE op text := public.prov_require_platform_operator();
BEGIN
  RETURN QUERY SELECT s.org_id, o.slug, o.name, s.code, s.created_at, s.units_done, s.units_total, s.finished_at, s.replaces, s.retired_at, s.replaced_by,
    (SELECT count(*)::int FROM public.organization_memberships m JOIN public.users u ON u.id = m.user_id
      WHERE m.org_id = s.org_id AND m.revoked_at IS NULL AND u.email NOT LIKE '%@sample-company.invalid'),
    EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.org_id = s.org_id AND m.user_id = op AND m.role = 'admin' AND m.revoked_at IS NULL)
  FROM public.sample_companies s JOIN public.organizations o ON o.id = s.org_id
  WHERE o.data_mode = 'sample_company' ORDER BY s.created_at DESC LIMIT 50;
END $$;
--> statement-breakpoint
-- The fictional people of a sample company (ids, names, roles), for the build: who prepares, who approves.
CREATE FUNCTION prov_sample_people(p_org uuid) RETURNS TABLE (user_id text, name text, email text, role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_platform_operator();
  IF NOT public.is_sample_company(p_org) THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  RETURN QUERY SELECT u.id, u.name, u.email, m.role FROM public.organization_memberships m JOIN public.users u ON u.id = m.user_id
    WHERE m.org_id = p_org AND m.revoked_at IS NULL AND u.email LIKE '%@sample-company.invalid' ORDER BY m.role, u.email;
END $$;
--> statement-breakpoint
-- Take the build for a short step (a lease, so two console tabs never build at once). Returns the progress and
-- whether this caller holds the lease.
CREATE FUNCTION prov_sample_lease(p_org uuid, p_seconds integer) RETURNS TABLE (units_done integer, units_total integer, finished boolean, leased boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE s public.sample_companies%ROWTYPE; got boolean := false;
BEGIN
  PERFORM public.prov_require_platform_operator();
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
-- Record the build's progress (never backwards) and release the lease; at the last unit the company is finished and,
-- for a reset, the real people's active memberships of the replaced company move here (same roles and entity scopes)
-- and the replaced company is retired. Nothing is deleted.
CREATE FUNCTION prov_sample_progress(p_org uuid, p_units_done integer) RETURNS TABLE (units_done integer, units_total integer, finished boolean, moved integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE op text := public.prov_require_platform_operator(); s public.sample_companies%ROWTYPE; d int; mv int := 0; m record;
BEGIN
  SELECT * INTO s FROM public.sample_companies WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a sample company'); END IF;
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
               WHERE x.org_id = s.replaces AND x.revoked_at IS NULL AND u.email NOT LIKE '%@sample-company.invalid' FOR UPDATE OF x LOOP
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_sample_create(text, text, text, jsonb, jsonb, integer, uuid), prov_sample_companies(), prov_sample_people(uuid),
  prov_sample_lease(uuid, integer), prov_sample_progress(uuid, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_sample_create(text, text, text, jsonb, jsonb, integer, uuid), prov_sample_companies(), prov_sample_people(uuid),
  prov_sample_lease(uuid, integer), prov_sample_progress(uuid, integer) TO clearline_provisioning;
