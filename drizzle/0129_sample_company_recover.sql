-- v4 P0 (22 Dec 2026): a STUCK sample company can be recovered from the platform console, with no database access.
-- The live one was created from an older sample pack (98 steps; the 60-day Kestrelbay pack has 127): its units no longer
-- match the code, so every step was refused, and nothing on the console could replace it (a reset needs a FINISHED
-- company; a new one is refused while any current one exists). Runs as the schema owner. ADDITIVE except two
-- CREATE OR REPLACE (prov_sample_create, drizzle/0098; prov_sample_due, drizzle/0109), each changed only where marked "0129".
--
--  * prov_sample_create: a replacement may now be started for an UNFINISHED current company too (a stuck one). As
--    before, the old company is retired and its real members move over only when the replacement finishes.
--  * prov_sample_due: the server-side driver skips a company that a replacement is being built for (it would only
--    fail again and hold the lease).
--  * prov_sample_retire(org): an operator retires an unfinished sample company (nothing deleted; audited; 0111's trigger
--    removes the builder service account). A finished one is replaced with a reset instead.
--  * prov_sample_repair(org, people): before each step, an unfinished company gets back what the build needs if it is
--    missing: the builder service account as Admin (as 0111's backfill does) and any fictional person of the pack whose
--    role has no active member. Callable by the builder or an operator (prov_require_sample_builder); audited.
-- Trust boundary (unchanged): app.user_id is set by the app on the provisioning login.

CREATE OR REPLACE FUNCTION prov_sample_create(p_code text, p_name text, p_timezone text, p_engine_state jsonb, p_people jsonb, p_units_total integer, p_replaces uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE op text := public.prov_require_platform_operator(); o uuid; p jsonb; uid text; e text; n int := 0;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[a-z0-9]{4,12}$' THEN PERFORM public.prov_invalid('a sample company code is 4–12 lower-case letters or digits'); END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 200 THEN PERFORM public.prov_invalid('a name is 1–200 characters'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN PERFORM public.prov_invalid('not an IANA time zone'); END IF;
  IF jsonb_typeof(p_engine_state) IS DISTINCT FROM 'object' THEN PERFORM public.prov_invalid('engine state is an object'); END IF;
  IF jsonb_typeof(p_people) IS DISTINCT FROM 'array' OR jsonb_array_length(p_people) NOT BETWEEN 1 AND 10 THEN PERFORM public.prov_invalid('1–10 fictional people'); END IF;
  IF p_units_total IS NULL OR p_units_total NOT BETWEEN 1 AND 10000 THEN PERFORM public.prov_invalid('units total'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clearline|sample_companies'));
  IF p_replaces IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.sample_companies WHERE retired_at IS NULL) THEN PERFORM public.prov_invalid('a sample company already exists; reset it instead'); END IF;
  ELSE
    -- 0129: a current company, finished or not (an unfinished one may be stuck); an unfinished replacement is retired instead
    IF NOT EXISTS (SELECT 1 FROM public.sample_companies WHERE org_id = p_replaces AND retired_at IS NULL AND (finished_at IS NOT NULL OR replaces IS NULL)) THEN
      PERFORM public.prov_invalid('only a current sample company can be replaced');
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
CREATE OR REPLACE FUNCTION prov_sample_due(p_limit integer) RETURNS TABLE (org_id uuid, created_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.org_id, s.created_by FROM public.sample_companies s
  WHERE s.finished_at IS NULL AND s.retired_at IS NULL AND (s.lease_until IS NULL OR s.lease_until < now())
    AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())
    AND NOT EXISTS (SELECT 1 FROM public.sample_companies r WHERE r.replaces = s.org_id AND r.retired_at IS NULL) -- 0129
  ORDER BY s.created_at LIMIT least(greatest(coalesce(p_limit, 1), 1), 20)
$$;
--> statement-breakpoint
CREATE FUNCTION prov_sample_retire(p_org uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE op text := public.prov_require_platform_operator(); s public.sample_companies%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clearline|sample_companies'));
  SELECT * INTO s FROM public.sample_companies WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  IF s.retired_at IS NOT NULL THEN PERFORM public.prov_invalid('this sample company was already retired'); END IF;
  IF s.finished_at IS NOT NULL THEN PERFORM public.prov_invalid('a finished sample company is replaced with a reset, not retired'); END IF;
  UPDATE public.sample_companies SET retired_at = now(), retired_by = op, lease_until = NULL WHERE org_id = p_org;
  PERFORM public.prov_audit(p_org, 'sample_company_retired', 'organization', p_org::text,
    format('Unfinished sample company %s retired from the platform console at step %s of %s; nothing deleted', s.code, s.units_done, s.units_total),
    jsonb_build_object('code', s.code, 'unitsDone', s.units_done, 'unitsTotal', s.units_total, 'operatorUserId', op, 'lastErrorCode', s.last_error_code));
END $$;
--> statement-breakpoint
CREATE FUNCTION prov_sample_repair(p_org uuid, p_people jsonb) RETURNS TABLE (builder_added boolean, people_added integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE s public.sample_companies%ROWTYPE; svc text; added boolean := false; n int := 0; p jsonb; e text; uid text;
BEGIN
  PERFORM public.prov_require_sample_builder();
  SELECT * INTO s FROM public.sample_companies WHERE org_id = p_org;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  IF s.retired_at IS NOT NULL OR s.finished_at IS NOT NULL THEN RETURN QUERY SELECT false, 0; RETURN; END IF;
  IF jsonb_typeof(p_people) IS DISTINCT FROM 'array' OR jsonb_array_length(p_people) > 10 THEN PERFORM public.prov_invalid('0–10 fictional people'); END IF;
  svc := public.sample_builder_ensure();
  IF EXISTS (SELECT 1 FROM public.service_accounts WHERE user_id = svc AND revoked_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM public.organization_memberships WHERE org_id = p_org AND user_id = svc AND role = 'admin' AND revoked_at IS NULL) THEN
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (p_org, svc, 'admin')
      ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'admin', entity_scoped = false, revoked_at = NULL;
    PERFORM public.prov_audit(p_org, 'sample_builder_added', 'organization', p_org::text,
      'Repaired: the sample company builder (service account) is Admin of this company again while it is built', jsonb_build_object('serviceAccount', svc, 'repair', true));
    added := true;
  END IF;
  FOR p IN SELECT * FROM jsonb_array_elements(p_people) LOOP
    IF coalesce(p->>'local', '') !~ '^[a-z]{2,20}$' OR p->>'role' NOT IN ('payment_ops', 'finance', 'approver', 'viewer')
       OR p->>'name' NOT LIKE '%(fictional)%' THEN PERFORM public.prov_invalid('a fictional person'); END IF;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.organization_memberships m JOIN public.users u ON u.id = m.user_id
      WHERE m.org_id = p_org AND m.role = p->>'role' AND m.revoked_at IS NULL AND u.email LIKE '%@sample-company.invalid');
    e := (p->>'local') || '-' || s.code || '@sample-company.invalid';
    SELECT id INTO uid FROM public.users WHERE email = e;
    IF uid IS NULL THEN
      uid := gen_random_uuid()::text;
      INSERT INTO public.users (id, name, email, email_verified) VALUES (uid, btrim(p->>'name'), e, false);
    END IF;
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (p_org, uid, p->>'role')
      ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role, entity_scoped = false, revoked_at = NULL;
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.prov_audit(p_org, 'sample_people_repaired', 'organization', p_org::text,
      format('Repaired: %s missing fictional person(s) added back to the sample company', n), jsonb_build_object('added', n));
  END IF;
  RETURN QUERY SELECT added, n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_sample_retire(uuid), prov_sample_repair(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_sample_retire(uuid), prov_sample_repair(uuid, jsonb) TO clearline_provisioning;
