-- fix/sample-company-server-build: the server builds a sample company (a cron route and the job worker), not the
-- operator's open browser tab; a failing step is recorded and retried with backoff. Runs as the schema owner.
-- ADDITIVE ONLY: four new columns on sample_companies (all nullable or defaulted), three new prov_* functions and a
-- trigger; no existing column, function, policy or grant changes.
--
--  * last_error_code / last_error_at / failures / next_attempt_at: the last failed step's reason CODE (never a message,
--    so no secret can land here) and time, how many attempts failed in a row, and when the driver tries again.
--    Members already read their own row (drizzle/0098), so the merchant shell can say why preparation stopped.
--  * prov_sample_due(): the unfinished, current sample companies whose lease is free and whose backoff has passed, with
--    the operator who created each one (the build acts as that operator, the company's Admin, exactly as the console
--    does; every prov_* function it calls still checks that the operator is an active platform operator). No operator
--    check itself: the driver has no signed-in person; only the provisioning login may call it.
--  * prov_sample_failures(): each company's last failure, for the platform console (operators only).
--  * prov_sample_failed(org, code): records the failure, releases the lease and sets the backoff (1, 2, 4 … 30 min).
--    Audited once per run of failures (the first one, or when the reason changes), not on every retry.
--  * a trigger clears the failure when units_done moves forward.
ALTER TABLE sample_companies ADD COLUMN last_error_code text, ADD COLUMN last_error_at timestamp with time zone,
  ADD COLUMN failures integer NOT NULL DEFAULT 0, ADD COLUMN next_attempt_at timestamp with time zone;
--> statement-breakpoint
CREATE FUNCTION prov_sample_due(p_limit integer) RETURNS TABLE (org_id uuid, created_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.org_id, s.created_by FROM public.sample_companies s
  WHERE s.finished_at IS NULL AND s.retired_at IS NULL AND (s.lease_until IS NULL OR s.lease_until < now())
    AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())
  ORDER BY s.created_at LIMIT least(greatest(coalesce(p_limit, 1), 1), 20)
$$;
--> statement-breakpoint
CREATE FUNCTION prov_sample_failed(p_org uuid, p_code text) RETURNS TABLE (failures integer, next_attempt_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE s public.sample_companies%ROWTYPE; c text := CASE WHEN p_code ~ '^[A-Z][A-Z0-9_]{1,63}$' THEN p_code ELSE 'STEP_FAILED' END; n int; nx timestamptz;
BEGIN
  SELECT * INTO s FROM public.sample_companies WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a sample company'); END IF;
  IF s.finished_at IS NOT NULL OR s.retired_at IS NOT NULL THEN RETURN QUERY SELECT s.failures, s.next_attempt_at; RETURN; END IF;
  n := s.failures + 1;
  nx := now() + make_interval(mins => least(power(2, least(n - 1, 5))::int, 30));
  UPDATE public.sample_companies SET last_error_code = c, last_error_at = now(), failures = n, next_attempt_at = nx, lease_until = NULL WHERE org_id = p_org;
  IF s.failures = 0 OR s.last_error_code IS DISTINCT FROM c THEN
    PERFORM public.prov_audit(p_org, 'sample_company_build_failed', 'organization', p_org::text,
      format('Sample company %s: preparation stopped at step %s of %s (%s); retried automatically', s.code, s.units_done + 1, s.units_total, c),
      jsonb_build_object('code', s.code, 'reason', c, 'step', s.units_done + 1, 'unitsTotal', s.units_total));
  END IF;
  RETURN QUERY SELECT n, nx;
END $$;
--> statement-breakpoint
-- What the console shows besides prov_sample_companies (drizzle/0098, unchanged): each company's last failure.
CREATE FUNCTION prov_sample_failures() RETURNS TABLE (org_id uuid, last_error_code text, last_error_at timestamptz, failures integer, next_attempt_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_platform_operator();
  RETURN QUERY SELECT s.org_id, s.last_error_code, s.last_error_at, s.failures, s.next_attempt_at FROM public.sample_companies s WHERE s.last_error_code IS NOT NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_sample_due(integer), prov_sample_failed(uuid, text), prov_sample_failures() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_sample_due(integer), prov_sample_failed(uuid, text), prov_sample_failures() TO clearline_provisioning;
--> statement-breakpoint
CREATE FUNCTION sample_company_progress_clears_failure() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.units_done > OLD.units_done THEN
    NEW.last_error_code := NULL; NEW.last_error_at := NULL; NEW.failures := 0; NEW.next_attempt_at := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sample_company_progress_clears_failure() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER sample_companies_progress_clears_failure BEFORE UPDATE OF units_done ON sample_companies FOR EACH ROW EXECUTE FUNCTION sample_company_progress_clears_failure();
