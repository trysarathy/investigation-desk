-- v4 M1 part 2 (founder brief §1, §2, §6). APPROVAL-ONLY: two new organisation tables for continuous chain reading.
--   * chain_streams: how far one watched wallet has been read on one chain. `version` goes up by exactly one per saved
--     change, so two workers can never both save; the start never changes.
--   * chain_events: every transfer read, with its raw log. Known by (wallet, chain, transaction, log, block). Never
--     deleted and never edited: only `final` and `rolled_back_at` change. The database itself allows one live copy of a
--     transfer, so it can never count in two blocks at once.
--   * Written by a member who may reconcile, in their own context (row-level security), like chain_transfers.
--   * entity_wallets may hold a Base wallet. prov_add_entity_wallet is NOT changed: it still takes Ethereum and TRON
--     only, so nobody can add a Base wallet until the founder turns Base on for real workspaces (B85).
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
ALTER TABLE "entity_wallets" DROP CONSTRAINT "entity_wallets_network_chk";
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_network_chk" CHECK ("network" in ('ethereum','tron','base'));
--> statement-breakpoint
ALTER TABLE "entity_wallets" DROP CONSTRAINT "entity_wallets_address_chk";
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_address_chk" CHECK (("network" in ('ethereum','base') AND "address" ~ '^0x[0-9a-f]{40}$' AND "address" <> '0x0000000000000000000000000000000000000000')
  OR ("network" = 'tron' AND "address" ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'));
--> statement-breakpoint
CREATE TABLE "chain_streams" (
	"org_id" uuid NOT NULL,
	"entity_id" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" bigint NOT NULL,
	"version" integer NOT NULL,
	"start_block" bigint NOT NULL,
	"cursor_block" bigint NOT NULL,
	"final_block" bigint NOT NULL,
	"head_block" bigint NOT NULL,
	"checkpoints" jsonb NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chain_streams_org_id_wallet_id_chain_id_pk" PRIMARY KEY("org_id","wallet_id","chain_id"),
	CONSTRAINT "chain_streams_blocks_chk" CHECK ("version" >= 1 AND "start_block" >= 0 AND "cursor_block" >= "start_block" - 1 AND "final_block" between "start_block" - 1 AND "cursor_block" AND "head_block" >= 0),
	CONSTRAINT "chain_streams_checkpoints_chk" CHECK (jsonb_typeof("checkpoints") = 'array' AND jsonb_array_length("checkpoints") <= 200)
);
--> statement-breakpoint
CREATE TABLE "chain_events" (
	"org_id" uuid NOT NULL,
	"entity_id" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"chain_id" bigint NOT NULL,
	"tx_hash" text NOT NULL,
	"log_index" integer NOT NULL,
	"block_hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"block_at" timestamp with time zone NOT NULL,
	"token_contract" text NOT NULL,
	"symbol" text NOT NULL,
	"decimals" integer NOT NULL,
	"amount_base_units" numeric(78, 0) NOT NULL,
	"from_address" text NOT NULL,
	"from_address_enc" text,
	"from_address_bidx" text,
	"raw" jsonb NOT NULL,
	"raw_enc" text,
	"final" boolean DEFAULT false NOT NULL,
	"rolled_back_at" timestamp with time zone,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chain_events_pk" PRIMARY KEY("org_id","wallet_id","chain_id","tx_hash","log_index","block_hash"),
	CONSTRAINT "chain_events_hash_chk" CHECK ("tx_hash" ~ '^0x[0-9a-f]{64}$' AND "block_hash" ~ '^0x[0-9a-f]{64}$' AND "log_index" >= 0 AND "block_number" >= 0),
	CONSTRAINT "chain_events_amount_chk" CHECK ("amount_base_units" > 0 AND "decimals" between 0 and 36),
	CONSTRAINT "chain_events_final_chk" CHECK (NOT "final" OR "rolled_back_at" IS NULL),
	CONSTRAINT "chain_events_sealed_chk" CHECK (("from_address_enc" IS NULL) = ("from_address_bidx" IS NULL) AND ("from_address_enc" IS NULL OR "from_address_enc" ~ '^ce1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+$')
	  AND ("from_address_bidx" IS NULL OR "from_address_bidx" ~ '^[0-9a-f]{64}$') AND ("raw_enc" IS NULL OR "raw_enc" ~ '^ce1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+$'))
);
--> statement-breakpoint
ALTER TABLE "chain_streams" ADD CONSTRAINT "chain_streams_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chain_streams" ADD CONSTRAINT "chain_streams_wallet_fk" FOREIGN KEY ("org_id","wallet_id") REFERENCES "public"."entity_wallets"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chain_events" ADD CONSTRAINT "chain_events_stream_fk" FOREIGN KEY ("org_id","wallet_id","chain_id") REFERENCES "public"."chain_streams"("org_id","wallet_id","chain_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- One live copy of a transfer.
CREATE UNIQUE INDEX "chain_events_live_uq" ON "chain_events" USING btree ("org_id","wallet_id","chain_id","tx_hash","log_index") WHERE "rolled_back_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "chain_events_block_idx" ON "chain_events" USING btree ("org_id","wallet_id","chain_id","block_number") WHERE "rolled_back_at" IS NULL;
--> statement-breakpoint
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['chain_streams','chain_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('CREATE POLICY merchant_isolation ON %I USING (org_id = app_org_id() AND app_is_member(org_id)) WITH CHECK (org_id = app_org_id() AND app_is_member(org_id))', tbl);
    EXECUTE format('CREATE POLICY provider_full_grant_read ON %I FOR SELECT USING (app_provider_full_access(org_id))', tbl);
    EXECUTE format('CREATE POLICY entity_scope ON %I AS RESTRICTIVE FOR ALL TO clearline_app USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[])) WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))', tbl);
    EXECUTE format('CREATE POLICY auditor_read ON %I AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false)', tbl);
    EXECUTE format('CREATE POLICY auditor_no_insert ON %I AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()))', tbl);
    EXECUTE format('CREATE POLICY auditor_no_update ON %I AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()))', tbl);
    EXECUTE format('CREATE POLICY auditor_no_delete ON %I AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()))', tbl);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO clearline_app', tbl);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', tbl || '_no_delete', tbl);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable()', tbl || '_self_serve_writable', tbl);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE (version, cursor_block, final_block, head_block, checkpoints, saved_at) ON chain_streams TO clearline_app;
--> statement-breakpoint
GRANT UPDATE (final, rolled_back_at) ON chain_events TO clearline_app;
--> statement-breakpoint
CREATE FUNCTION keep_chain_stream() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE moving text[] := ARRAY['version','cursor_block','final_block','head_block','checkpoints','saved_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM entity_wallets w WHERE w.org_id = NEW.org_id AND w.id = NEW.wallet_id AND w.entity_id = NEW.entity_id AND w.status = 'active') THEN
      RAISE EXCEPTION 'a stream follows an active wallet of its own entity' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.version <> 1 THEN RAISE EXCEPTION 'a new stream starts at version 1' USING ERRCODE = 'check_violation'; END IF;
  ELSIF (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving) OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a stream keeps its wallet, chain and start, and moves one version at a time' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER chain_streams_keep BEFORE INSERT OR UPDATE ON chain_streams FOR EACH ROW EXECUTE FUNCTION keep_chain_stream();
--> statement-breakpoint
CREATE FUNCTION keep_chain_event() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE moving text[] := ARRAY['final','rolled_back_at','from_address_enc','from_address_bidx','raw_enc'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.final OR NEW.rolled_back_at IS NOT NULL THEN RAISE EXCEPTION 'a transfer is first saved as neither final nor rolled back' USING ERRCODE = 'check_violation'; END IF;
    IF NOT EXISTS (SELECT 1 FROM chain_streams s WHERE s.org_id = NEW.org_id AND s.wallet_id = NEW.wallet_id AND s.chain_id = NEW.chain_id AND s.entity_id = NEW.entity_id) THEN
      RAISE EXCEPTION 'a transfer belongs to the entity of its stream' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving) THEN
    RAISE EXCEPTION 'what was read from the chain never changes' USING ERRCODE = 'check_violation';
  ELSIF OLD.final AND NOT NEW.final AND NEW.rolled_back_at IS NULL THEN
    RAISE EXCEPTION 'a final transfer only stops being final when it is rolled back' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER chain_events_keep BEFORE INSERT OR UPDATE ON chain_events FOR EACH ROW EXECUTE FUNCTION keep_chain_event();
--> statement-breakpoint
CREATE TRIGGER chain_events_sealed_guard BEFORE UPDATE ON chain_events FOR EACH ROW EXECUTE FUNCTION guard_sealed_update('from_address_enc,raw_enc', 'from_address_bidx', '');
