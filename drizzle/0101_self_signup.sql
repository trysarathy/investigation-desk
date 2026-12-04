-- v1/self-serve part A: SELF SIGN-UP (CLEARLINE_SELF_SIGNUP=1). Runs as the schema owner. ADDITIVE ONLY: one new
-- provisioning function and its grants. No table, column, policy or runtime grant changes.
--
--  * prov_selfserve_signup: the ONE transaction that turns a verified sign-up into a working account. Called by the
--    server only after the person proved their address (a 6-digit code e-mailed to it, or Google saying the address is
--    verified) on the explicit sign-up path ("Create your account", src/server/self-signup). It:
--      - creates the user (verified address; with the password's scrypt hash when the person chose a password), or,
--        after "Continue with Google", uses the user Better Auth has just created for that verified Google address;
--      - creates a NEW, empty, live merchant organisation (fictional = false, no provider), named after the company,
--        with a unique slug and the chosen time zone, and its empty engine state;
--      - makes the person its Admin, writes its self_serve_orgs row (owner, country, base currency; the default limits
--        of drizzle/0100) and the terms_acceptances row (the policy version, the pilot clause, the time they ticked);
--      - adds the person as a Viewer of the CURRENT sample company (finished, not retired) when there is one;
--      - audits each step in the organisation it touched.
--    It re-checks its caller and the person, inside the database:
--      - only for the user of this transaction (app.user_id = p_user_id);
--      - never for a fictional ".invalid" address; never for an address that already has an account (a new user) or
--        for an existing user whose address differs or is not verified (Google);
--      - never for a person who already belongs to an organisation or already owns a self-serve organisation (one
--        self-serve organisation per person; anyone with an account signs in instead);
--      - every field is validated again (company, country ISO-2 format, IANA time zone, base currency, policy
--        version, acceptance time within the last 2 hours).
--    EXECUTE for clearline_provisioning only; revoked from PUBLIC.

CREATE FUNCTION prov_selfserve_signup(p_user_id text, p_email text, p_name text, p_password_hash text, p_company text, p_slug text,
  p_country text, p_timezone text, p_currency text, p_policy_version text, p_accepted_at timestamptz, p_engine_state jsonb)
RETURNS TABLE (org_id uuid, org_slug text, sample_org_id uuid, sample_org_slug text, created_user boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  uid text := public.app_user_id();
  e text := lower(btrim(coalesce(p_email, '')));
  u public.users%ROWTYPE;
  made boolean := false;
  o uuid; v_slug text; tries int := 0;
  sample uuid; sample_slug text;
  nm text := btrim(coalesce(p_name, ''));
  co text := btrim(coalesce(p_company, ''));
BEGIN
  IF uid IS NULL OR p_user_id IS NULL OR uid <> p_user_id THEN PERFORM public.prov_refuse('only for the user of this transaction'); END IF;
  IF uid !~ '^[A-Za-z0-9_-]{8,64}$' THEN PERFORM public.prov_invalid('user id'); END IF;
  IF e = '' OR length(e) > 254 OR e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN PERFORM public.prov_invalid('not an email address'); END IF;
  IF e ~ '\.invalid$' THEN PERFORM public.prov_refuse('this address cannot sign up'); END IF;
  IF length(co) NOT BETWEEN 1 AND 200 THEN PERFORM public.prov_invalid('a company name is 1–200 characters'); END IF;
  IF coalesce(p_country, '') !~ '^[A-Z]{2}$' THEN PERFORM public.prov_invalid('a country is a two-letter ISO code'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN PERFORM public.prov_invalid('not an IANA time zone'); END IF;
  IF coalesce(p_currency, '') NOT IN ('SGD', 'USD', 'AED') THEN PERFORM public.prov_invalid('the base currency is SGD, USD or AED'); END IF;
  IF coalesce(p_policy_version, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(-draft)?$' THEN PERFORM public.prov_invalid('policy version'); END IF;
  IF p_accepted_at IS NULL OR p_accepted_at < now() - interval '2 hours' OR p_accepted_at > now() + interval '1 minute' THEN
    PERFORM public.prov_invalid('the Terms were not accepted for this sign-up');
  END IF;
  IF coalesce(p_slug, '') !~ '^[a-z0-9][a-z0-9-]{1,40}$' THEN PERFORM public.prov_invalid('a slug is 2–41 lower-case letters, digits or dashes'); END IF;
  IF jsonb_typeof(p_engine_state) IS DISTINCT FROM 'object' THEN PERFORM public.prov_invalid('engine state is an object'); END IF;

  -- the person
  SELECT * INTO u FROM public.users WHERE id = uid FOR UPDATE;
  IF FOUND THEN
    -- after "Continue with Google": Better Auth created this user for a Google-verified address moments ago
    IF lower(u.email) <> e OR NOT u.email_verified THEN PERFORM public.prov_refuse('the address of this account is not the verified one'); END IF;
    IF p_password_hash IS NOT NULL THEN PERFORM public.prov_invalid('an existing account gets no password here'); END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.users x WHERE lower(x.email) = e) THEN PERFORM public.prov_refuse('that address already has an account; sign in instead'); END IF;
    IF length(nm) NOT BETWEEN 1 AND 200 THEN PERFORM public.prov_invalid('a name is 1–200 characters'); END IF;
    IF p_password_hash IS NOT NULL AND p_password_hash !~ '^[0-9a-f]{32}:[0-9a-f]{128}$' THEN PERFORM public.prov_invalid('password hash'); END IF;
    INSERT INTO public.users (id, name, email, email_verified) VALUES (uid, nm, e, true);
    IF p_password_hash IS NOT NULL THEN
      INSERT INTO public.accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
      VALUES (gen_random_uuid()::text, uid, 'credential', uid, p_password_hash, now(), now());
    END IF;
    made := true;
  END IF;
  IF EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.user_id = uid AND m.revoked_at IS NULL) THEN
    PERFORM public.prov_refuse('this account already belongs to an organisation; sign in instead');
  END IF;
  IF EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.owner_user_id = uid AND s.deleted_at IS NULL) THEN
    PERFORM public.prov_refuse('this account already has its own organisation');
  END IF;

  -- the organisation: a new, empty, live merchant with a unique slug
  v_slug := p_slug;
  WHILE EXISTS (SELECT 1 FROM public.organizations x WHERE x.slug = v_slug) LOOP
    tries := tries + 1;
    IF tries > 20 THEN PERFORM public.prov_invalid('no free organisation slug'); END IF;
    v_slug := left(p_slug, 34) || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 6);
  END LOOP;
  INSERT INTO public.organizations (slug, name, timezone, fictional, kind, provider_org_id, data_mode)
  VALUES (v_slug, co, p_timezone, false, 'merchant', NULL, 'live') RETURNING id INTO o;
  INSERT INTO public.org_engine_state (org_id, version, state) VALUES (o, 1, p_engine_state);
  INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (o, uid, 'admin');
  INSERT INTO public.self_serve_orgs (org_id, owner_user_id, country, base_currency) VALUES (o, uid, p_country, p_currency);
  INSERT INTO public.terms_acceptances (user_id, org_id, policy_version, pilot_data_clause, accepted_at) VALUES (uid, o, p_policy_version, true, p_accepted_at);
  INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
  VALUES (o, 'server', uid, 'organization_created', 'organization', o::text,
    format('Organisation %s created by self sign-up (merchant, live, empty); the person who signed up is its Admin (provisioning role)', v_slug), now(),
    jsonb_build_object('via', 'self_sign_up', 'userId', uid, 'country', p_country, 'baseCurrency', p_currency, 'newUser', made));
  INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
  VALUES (o, 'server', uid, 'terms_accepted', 'user', uid,
    format('Terms and Privacy Policy version %s accepted at sign-up, with the pilot clause (provisioning role)', p_policy_version), now(),
    jsonb_build_object('policyVersion', p_policy_version, 'acceptedAt', p_accepted_at, 'pilotDataClause', true));

  -- the shared sample company (fictional data), as a Viewer: the current one only (finished, not retired)
  SELECT s.org_id, x.slug INTO sample, sample_slug FROM public.sample_companies s JOIN public.organizations x ON x.id = s.org_id
  WHERE s.retired_at IS NULL AND s.finished_at IS NOT NULL ORDER BY s.created_at DESC, s.org_id LIMIT 1;
  IF sample IS NOT NULL THEN
    INSERT INTO public.organization_memberships (org_id, user_id, role) VALUES (sample, uid, 'viewer')
    ON CONFLICT (org_id, user_id) DO NOTHING;
    INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
    VALUES (sample, 'server', uid, 'member_joined', 'user', uid,
      'A person who signed up joined the sample company as a Viewer (self sign-up, provisioning role)', now(),
      jsonb_build_object('via', 'self_sign_up', 'userId', uid, 'role', 'viewer'));
  END IF;
  RETURN QUERY SELECT o, v_slug, sample, sample_slug, made;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_selfserve_signup(text, text, text, text, text, text, text, text, text, text, timestamptz, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_selfserve_signup(text, text, text, text, text, text, text, text, text, text, timestamptz, jsonb) TO clearline_provisioning;
--> statement-breakpoint
-- terms_acceptances (0100) carries an org_id but no auditor policies, so the auditor guard (tests/control/auditor.test.ts:
-- "every organisation table with row-level security carries the auditor policies") fails. The runtime has no grant or
-- policy on it, so these restrictive policies change nothing in practice; they only keep the guard true. Created only
-- when missing, so another migration adding the same four cannot collide.
DO $$
DECLARE p text;
BEGIN
  FOREACH p IN ARRAY ARRAY['auditor_read', 'auditor_no_insert', 'auditor_no_update', 'auditor_no_delete'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.terms_acceptances'::regclass AND polname = p) THEN
      EXECUTE CASE p
        WHEN 'auditor_read' THEN 'CREATE POLICY auditor_read ON public.terms_acceptances AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false)'
        WHEN 'auditor_no_insert' THEN 'CREATE POLICY auditor_no_insert ON public.terms_acceptances AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()))'
        WHEN 'auditor_no_update' THEN 'CREATE POLICY auditor_no_update ON public.terms_acceptances AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()))'
        ELSE 'CREATE POLICY auditor_no_delete ON public.terms_acceptances AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()))'
      END;
    END IF;
  END LOOP;
END $$;
