-- feat/chain-live: CHAIN-CHECK JOBS. Runs as the schema owner. ADDITIVE ONLY: one new table, one new function, new
-- policies and grants on them; no existing table, column, function, policy or grant changes.
--
-- With live chain reads on (CLEARLINE_CHAIN_LIVE=1), "Run reconciliation" no longer reads the chain inside the request
-- (it timed out: HTTP 504). It queues one chain-check job per payment instead and answers at once. A worker
-- (the cron route, or the member's own page polling while a run is in progress) takes due jobs in short batches, reads
-- the chain for each payment and stores what it read exactly as before (chain_transfers, chain_reads), then re-runs the
-- entity's reconciliation once a batch's jobs are all finished.
--
--  * status: queued → running → done | failed. A failed read goes back to queued with a growing wait (run_after) until
--    max_attempts; then failed, with last_error in plain English (never a URL, a key or an address).
--  * One open job per payment: a second request for a payment already queued or running changes nothing.
--  * order_id names the payment (no foreign key, as rule_change_notices: an upload's retention purge removes the
--    invoice and its jobs together, src/server/upload-retention.ts).
--  * batch_id groups the jobs one request queued; reconciled_at is set once that batch's reconciliation re-ran.
--  * Row-level security as every merchant table: the organisation's members only, the member's entity scope, the
--    Auditor policies (drizzle/0078); a job is queued by and for the signed-in member (requested_by = app_user_id()).
--    The runtime may read, insert and update (claim, finish); never delete. The self-serve write guard (0102) applies.
--  * chain_checks_due (jobs login only): which (organisation, entity, member) have a due job, ids only, so the cron
--    route can act as that member. The work itself runs on the runtime login under row-level security.

CREATE TABLE chain_check_jobs (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  entity_id text NOT NULL,
  order_id text NOT NULL,
  batch_id uuid NOT NULL,
  requested_by text NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 4,
  last_error text,
  run_after timestamp with time zone NOT NULL DEFAULT now(),
  locked_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  finished_at timestamp with time zone,
  reconciled_at timestamp with time zone,
  result jsonb,
  CONSTRAINT chain_check_jobs_pk PRIMARY KEY (org_id, id),
  CONSTRAINT chain_check_jobs_entity_fk FOREIGN KEY (org_id, entity_id) REFERENCES merchant_entities(org_id, id),
  CONSTRAINT chain_check_jobs_status_chk CHECK (status IN ('queued','running','done','failed')),
  CONSTRAINT chain_check_jobs_attempts_chk CHECK (attempts >= 0 AND max_attempts BETWEEN 1 AND 10 AND attempts <= max_attempts),
  CONSTRAINT chain_check_jobs_error_chk CHECK (last_error IS NULL OR length(last_error) <= 300),
  CONSTRAINT chain_check_jobs_finished_chk CHECK ((status IN ('done','failed')) = (finished_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX chain_check_jobs_open_uq ON chain_check_jobs (org_id, order_id) WHERE status IN ('queued','running');
--> statement-breakpoint
CREATE INDEX chain_check_jobs_due_idx ON chain_check_jobs (status, run_after) WHERE status IN ('queued','running');
--> statement-breakpoint
CREATE INDEX chain_check_jobs_batch_idx ON chain_check_jobs (org_id, entity_id, batch_id);
--> statement-breakpoint
CREATE INDEX chain_check_jobs_order_idx ON chain_check_jobs (org_id, order_id, created_at);
--> statement-breakpoint
ALTER TABLE chain_check_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE chain_check_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON chain_check_jobs FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON chain_check_jobs USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON chain_check_jobs AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE POLICY requested_by_self ON chain_check_jobs AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (requested_by = app_user_id());
--> statement-breakpoint
CREATE POLICY auditor_read ON chain_check_jobs AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON chain_check_jobs AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON chain_check_jobs AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON chain_check_jobs AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON chain_check_jobs TO clearline_app;
--> statement-breakpoint
-- the self-serve write guard every organisation table carries (drizzle/0102): a suspended or deleted self-serve
-- workspace queues and runs no chain check
CREATE TRIGGER chain_check_jobs_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON chain_check_jobs FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
--> statement-breakpoint

-- Which (organisation, entity, member) have a chain-check job due now (queued and due, or running with a lock older
-- than two minutes: its invocation ended). Ids only. The cron route then acts as that member, under row-level security.
CREATE FUNCTION chain_checks_due(at timestamp with time zone, lim integer) RETURNS TABLE (org_id uuid, entity_id text, requested_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT j.org_id, j.entity_id, j.requested_by FROM public.chain_check_jobs j
  WHERE (j.status = 'queued' AND j.run_after <= at) OR (j.status = 'running' AND j.locked_at < at - interval '2 minutes')
     OR (j.status IN ('done','failed') AND j.reconciled_at IS NULL)
  LIMIT greatest(least(lim, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION chain_checks_due(timestamp with time zone, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chain_checks_due(timestamp with time zone, integer) TO clearline_jobs;
