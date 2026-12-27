-- v4 M1, decision B239 (brief architecture 1, "Offchain sources ... + a CSV importer"; reader B238): movements read from a
-- custodian's or exchange's transaction-history CSV, stored so they can be shown and later matched.
-- APPROVAL-ONLY: a new organisation table.
--   * One row per (organisation, kind, source, the source's own id): the same movement read again is stored once.
--   * Written only by Finance or Payment Operations (the people who upload files, `merchant_upload`), as themselves,
--     for an entity in their scope; never by an Auditor or the public demo visitor (its sessions are read only, 0122).
--   * Exact base units (numeric, never a float), strictly positive; the direction says which way.
--   * Insert only: a stored row never changes (refuse_change); retention (the owner) deletes them.
--   * Read by every member of the organisation within their entity scope; not by an Auditor (no period rule yet).
-- Read-only on chain and at the source: nothing here can sign, move funds or call the source.
CREATE TABLE "offchain_transfers" (
	"org_id" uuid NOT NULL,
	"entity_id" text NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"account" text NOT NULL,
	"direction" text NOT NULL,
	"symbol" text NOT NULL,
	"decimals" integer NOT NULL,
	"amount_base_units" numeric(78, 0) NOT NULL,
	"network" text,
	"tx_hash" text,
	"counterparty" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"raw" jsonb NOT NULL,
	"imported_by" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offchain_transfers_pk" PRIMARY KEY("org_id","kind","source","external_id"),
	CONSTRAINT "offchain_transfers_kind_chk" CHECK ("kind" in ('custodian','exchange')),
	CONSTRAINT "offchain_transfers_direction_chk" CHECK ("direction" in ('in','out')),
	CONSTRAINT "offchain_transfers_text_chk" CHECK (length("source") BETWEEN 1 AND 120 AND length("external_id") BETWEEN 1 AND 200 AND length("account") BETWEEN 1 AND 200 AND length("symbol") BETWEEN 1 AND 20),
	CONSTRAINT "offchain_transfers_amount_chk" CHECK ("amount_base_units" > 0 AND "decimals" BETWEEN 0 AND 36),
	CONSTRAINT "offchain_transfers_network_chk" CHECK ("network" IS NULL OR "network" in ('ethereum','base','arbitrum_one','polygon','tron','solana'))
);
--> statement-breakpoint
ALTER TABLE "offchain_transfers" ADD CONSTRAINT "offchain_transfers_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "offchain_transfers" ADD CONSTRAINT "offchain_transfers_entity_fk" FOREIGN KEY ("org_id","entity_id") REFERENCES "public"."merchant_entities"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "offchain_transfers" ADD CONSTRAINT "offchain_transfers_user_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "offchain_transfers_entity_time_idx" ON "offchain_transfers" ("org_id","entity_id","occurred_at");
--> statement-breakpoint
ALTER TABLE offchain_transfers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE offchain_transfers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY offchain_transfers_read ON offchain_transfers FOR SELECT USING (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY offchain_transfers_insert ON offchain_transfers FOR INSERT
  WITH CHECK (org_id = app_org_id() AND imported_by = app_user_id() AND app_member_role(org_id) IN ('finance','payment_ops'));
--> statement-breakpoint
CREATE POLICY entity_scope ON offchain_transfers AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
-- The public demo visitor sees a row only when the person who imported it is one it may see (0122: one policy per table naming a person).
CREATE POLICY public_demo_authors ON offchain_transfers AS RESTRICTIVE FOR SELECT TO clearline_app
  USING ((SELECT app_user_id()) IS DISTINCT FROM 'svc-demo-visitor' OR public_demo_may_see(imported_by));
--> statement-breakpoint
CREATE POLICY auditor_read ON offchain_transfers AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON offchain_transfers AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON offchain_transfers AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON offchain_transfers AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON offchain_transfers TO clearline_app;
--> statement-breakpoint
CREATE TRIGGER offchain_transfers_no_change BEFORE UPDATE ON offchain_transfers FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
-- A self-serve organisation that is closed or erased cannot write (0102's guard, on every organisation table).
CREATE TRIGGER offchain_transfers_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON offchain_transfers FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
