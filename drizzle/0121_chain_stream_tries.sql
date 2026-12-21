-- v4 M1 part 3 (founder brief §10: a visible sync status per connector). APPROVAL-ONLY: one new organisation table and one
-- question for the job worker's login.
--   * chain_stream_tries: the last try to read one wallet on one chain: when, how many failures in a row, an error word
--     (never a message, address or URL), and when to try again.
--   * chain_streams_due: which Base wallets are due, and a member who may reconcile to act as. Live workspaces only: a
--     sample company never reads the real chain. A suspended or deleted self-serve workspace is left out.
CREATE TABLE "chain_stream_tries" (
	"org_id" uuid NOT NULL,
	"entity_id" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" bigint NOT NULL,
	"tried_at" timestamp with time zone NOT NULL,
	"next_try_at" timestamp with time zone NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"error" text,
	CONSTRAINT "chain_stream_tries_org_id_wallet_id_chain_id_pk" PRIMARY KEY("org_id","wallet_id","chain_id"),
	CONSTRAINT "chain_stream_tries_result_chk" CHECK ("failures" >= 0 AND ("failures" = 0) = ("error" IS NULL) AND ("error" IS NULL OR "error" ~ '^[a-z_]{1,40}$'))
);
--> statement-breakpoint
ALTER TABLE "chain_stream_tries" ADD CONSTRAINT "chain_stream_tries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chain_stream_tries" ADD CONSTRAINT "chain_stream_tries_wallet_fk" FOREIGN KEY ("org_id","wallet_id") REFERENCES "public"."entity_wallets"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE chain_stream_tries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE chain_stream_tries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON chain_stream_tries USING (org_id = app_org_id() AND app_is_member(org_id)) WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY provider_full_grant_read ON chain_stream_tries FOR SELECT USING (app_provider_full_access(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON chain_stream_tries AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE POLICY auditor_read ON chain_stream_tries AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON chain_stream_tries AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON chain_stream_tries AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON chain_stream_tries AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (tried_at, next_try_at, failures, error) ON chain_stream_tries TO clearline_app;
--> statement-breakpoint
CREATE TRIGGER chain_stream_tries_no_delete BEFORE DELETE ON chain_stream_tries FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER chain_stream_tries_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON chain_stream_tries FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
--> statement-breakpoint
CREATE FUNCTION chain_streams_due(p_at timestamp with time zone, p_limit integer) RETURNS TABLE (org_id uuid, wallet_id uuid, network text, acting_user text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT w.org_id, w.id, w.network, (SELECT min(m.user_id) FROM public.organization_memberships m WHERE m.org_id = w.org_id AND m.role IN ('payment_ops', 'finance') AND m.revoked_at IS NULL AND NOT m.entity_scoped)
    FROM public.entity_wallets w
    JOIN public.organizations o ON o.id = w.org_id AND o.data_mode = 'live'
    LEFT JOIN public.chain_stream_tries c ON c.org_id = w.org_id AND c.wallet_id = w.id
   WHERE w.status = 'active' AND w.network = 'base' AND (c.next_try_at IS NULL OR c.next_try_at <= p_at)
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = w.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL))
   ORDER BY coalesce(c.next_try_at, w.created_at), w.id LIMIT greatest(least(p_limit, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer) TO clearline_jobs;
