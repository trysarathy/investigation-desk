-- feat/ops-alerts: production error alerts without a paid service. Runs as the schema owner. ADDITIVE ONLY: two new
-- tables and five new functions; no existing table, column, function, policy or grant changes.
--
-- 1. ops_error_events: one row per server error the app logs (src/server/ops/log.ts -> the "database" error tracker,
--    src/server/ops/errors.ts). Only the event name, the error type and its code, and the release: never a message,
--    a stack, a path, an organisation, a person or a value. No login reads or writes the table directly.
-- 2. ops_cron_runs: one row per cron pass (the chain-check worker and the daily digest), with ok/failed and counts.
-- 3. ops_record_error(...): inserts one ops_error_events row. EXECUTE for the runtime and jobs logins. At most 500 rows
--    an hour are kept (an error storm cannot fill the database); rows older than 30 days are pruned as it goes.
-- 4. ops_record_cron_run(...): inserts one ops_cron_runs row. EXECUTE for the jobs login only (the cron routes).
-- 5. ops_digest(since): the founder's daily digest, COUNTS ONLY across every organisation: server errors by event,
--    type and code; chain-check jobs that failed; Xero journal drafts that failed; the last cron runs. No ids, names,
--    addresses or amounts. EXECUTE for the jobs login only.
-- 6. prov_ops_health(): the platform console's health page (platform operators only, through the provisioning login):
--    the counts above plus the latest failed chain jobs and failed Xero drafts with the organisation's slug and the
--    stored plain-English failure (both columns are capped at 300 characters and never hold a key or an address).

CREATE TABLE ops_error_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamp with time zone NOT NULL DEFAULT now(),
  event text NOT NULL,
  error_type text NOT NULL,
  code text,
  release text,
  CONSTRAINT ops_error_events_event_chk CHECK (event ~ '^[a-z0-9_]{1,64}$'),
  CONSTRAINT ops_error_events_type_chk CHECK (error_type ~ '^[A-Za-z0-9_.]{1,64}$'),
  CONSTRAINT ops_error_events_code_chk CHECK (code IS NULL OR code ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  CONSTRAINT ops_error_events_release_chk CHECK (release IS NULL OR release ~ '^[A-Za-z0-9_.:/-]{1,64}$')
);
--> statement-breakpoint
CREATE INDEX ops_error_events_at_idx ON ops_error_events (at);
--> statement-breakpoint
ALTER TABLE ops_error_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ops_error_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON ops_error_events FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE ops_cron_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  at timestamp with time zone NOT NULL DEFAULT now(),
  ok boolean NOT NULL,
  processed integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  CONSTRAINT ops_cron_runs_name_chk CHECK (name IN ('chain_checks', 'ops_digest')),
  CONSTRAINT ops_cron_runs_counts_chk CHECK (processed >= 0 AND failed >= 0)
);
--> statement-breakpoint
CREATE INDEX ops_cron_runs_name_at_idx ON ops_cron_runs (name, at DESC);
--> statement-breakpoint
ALTER TABLE ops_cron_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ops_cron_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON ops_cron_runs FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION ops_record_error(p_event text, p_type text, p_code text, p_release text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (SELECT count(*) FROM public.ops_error_events WHERE at > now() - interval '1 hour') >= 500 THEN RETURN false; END IF;
  INSERT INTO public.ops_error_events (event, error_type, code, release)
  VALUES (CASE WHEN p_event ~ '^[a-z0-9_]{1,64}$' THEN p_event ELSE 'unknown' END,
          CASE WHEN p_type ~ '^[A-Za-z0-9_.]{1,64}$' THEN p_type ELSE 'Error' END,
          CASE WHEN p_code ~ '^[A-Za-z0-9_.:-]{1,64}$' THEN p_code END,
          CASE WHEN p_release ~ '^[A-Za-z0-9_.:/-]{1,64}$' THEN p_release END);
  DELETE FROM public.ops_error_events WHERE id IN (SELECT id FROM public.ops_error_events WHERE at < now() - interval '30 days' ORDER BY id LIMIT 100);
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION ops_record_error(text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops_record_error(text, text, text, text) TO clearline_app, clearline_jobs;
--> statement-breakpoint

CREATE FUNCTION ops_record_cron_run(p_name text, p_ok boolean, p_processed integer, p_failed integer) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.ops_cron_runs (name, ok, processed, failed) VALUES (p_name, p_ok, greatest(coalesce(p_processed, 0), 0), greatest(coalesce(p_failed, 0), 0));
  DELETE FROM public.ops_cron_runs WHERE id IN (SELECT id FROM public.ops_cron_runs WHERE at < now() - interval '30 days' ORDER BY id LIMIT 500);
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION ops_record_cron_run(text, boolean, integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops_record_cron_run(text, boolean, integer, integer) TO clearline_jobs;
--> statement-breakpoint

-- The counts both the digest and the health page show (internal: no login may call it).
CREATE FUNCTION ops_counts(p_since timestamp with time zone) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'since', p_since,
    'errors', (SELECT count(*) FROM public.ops_error_events WHERE at >= p_since),
    'errors_by_kind', coalesce((SELECT jsonb_agg(jsonb_build_object('event', event, 'type', error_type, 'code', code, 'count', n, 'last_at', last_at) ORDER BY n DESC, event)
      FROM (SELECT event, error_type, code, count(*) AS n, max(at) AS last_at FROM public.ops_error_events WHERE at >= p_since
            GROUP BY event, error_type, code ORDER BY count(*) DESC LIMIT 20) e), '[]'::jsonb),
    'chain_jobs_failed', (SELECT count(*) FROM public.chain_check_jobs WHERE status = 'failed' AND finished_at >= p_since),
    'chain_jobs_queued', (SELECT count(*) FROM public.chain_check_jobs WHERE status = 'queued'),
    'chain_jobs_running', (SELECT count(*) FROM public.chain_check_jobs WHERE status = 'running'),
    'chain_jobs_oldest_queued_seconds', (SELECT coalesce(floor(extract(epoch FROM now() - min(created_at))), 0)::bigint FROM public.chain_check_jobs WHERE status = 'queued'),
    'xero_drafts_failed', (SELECT count(*) FROM public.ledger_journal_drafts WHERE status = 'failed' AND updated_at >= p_since),
    'cron', coalesce((SELECT jsonb_object_agg(name, jsonb_build_object('at', at, 'ok', ok, 'processed', processed, 'failed', failed))
      FROM (SELECT DISTINCT ON (name) name, at, ok, processed, failed FROM public.ops_cron_runs ORDER BY name, at DESC) c), '{}'::jsonb),
    'cron_failures', (SELECT count(*) FROM public.ops_cron_runs WHERE NOT ok AND at >= p_since)
  )
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION ops_counts(timestamp with time zone) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION ops_digest(p_since timestamp with time zone) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.ops_counts(p_since)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION ops_digest(timestamp with time zone) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops_digest(timestamp with time zone) TO clearline_jobs;
--> statement-breakpoint

CREATE FUNCTION prov_ops_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.prov_require_platform_operator();
  RETURN public.ops_counts(now() - interval '24 hours') || jsonb_build_object(
    'database_time', now(),
    'failed_chain_jobs', coalesce((SELECT jsonb_agg(jsonb_build_object('org', o.slug, 'entity', j.entity_id, 'error', j.last_error, 'attempts', j.attempts, 'finished_at', j.finished_at) ORDER BY j.finished_at DESC)
      FROM (SELECT * FROM public.chain_check_jobs WHERE status = 'failed' ORDER BY finished_at DESC LIMIT 10) j JOIN public.organizations o ON o.id = j.org_id), '[]'::jsonb),
    'failed_xero_drafts', coalesce((SELECT jsonb_agg(jsonb_build_object('org', o.slug, 'entity', d.entity_id, 'error', d.failure, 'attempts', d.attempts, 'at', d.updated_at) ORDER BY d.updated_at DESC)
      FROM (SELECT * FROM public.ledger_journal_drafts WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 10) d JOIN public.organizations o ON o.id = d.org_id), '[]'::jsonb)
  );
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION prov_ops_health() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_ops_health() TO clearline_provisioning;
