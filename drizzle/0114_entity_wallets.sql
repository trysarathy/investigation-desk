-- v3 Step 10 (Connect, spec §10 screen 7; §3 WOW 1 inside the pilot app; B41). APPROVAL-ONLY: a new organisation table.
-- The receiving wallets an entity watches. Until now a signed-up pilot customer had no wallet list: the receiving
-- addresses came only with the provider report, as each order's deposit address (B38). This migration adds the list
-- and its one write path; the Setup screen and the chain reader use it in follow-up PRs.
--   * One row per (entity, network, address). Ethereum addresses are stored lowercase (0x + 40 hex), Tron addresses
--     in base58 (T + 33). The checksum is checked before the call (src/lib/clearline/onboarding/wallets.ts).
--   * Read-only for the app role, like bank accounts (0039): only the provisioning path (an unscoped Admin, through
--     prov_add_entity_wallet / prov_remove_entity_wallet) adds or removes one, and each change is audited.
--   * Never deleted, never re-pointed: a wallet may be relabelled and removed once; a removed wallet is never
--     restored (adding the same address again makes a new row).
--   * The self-serve write guard (0102) as every organisation table.
--   * Isolation as every organisation table: merchant_isolation, provider read under a full grant, the RESTRICTIVE
--     entity_scope, and the Auditor's four policies (an Auditor reads configuration, writes nothing).
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
CREATE TABLE "entity_wallets" (
	"org_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" text NOT NULL,
	"network" text NOT NULL,
	"address" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "entity_wallets_org_id_id_pk" PRIMARY KEY("org_id","id"),
	CONSTRAINT "entity_wallets_network_chk" CHECK ("network" in ('ethereum','tron')),
	CONSTRAINT "entity_wallets_address_chk" CHECK (("network" = 'ethereum' AND "address" ~ '^0x[0-9a-f]{40}$' AND "address" <> '0x0000000000000000000000000000000000000000')
	  OR ("network" = 'tron' AND "address" ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')),
	CONSTRAINT "entity_wallets_label_chk" CHECK (length("label") between 1 and 80 AND "label" = btrim("label")),
	CONSTRAINT "entity_wallets_status_chk" CHECK ("status" in ('active','removed') and ("status" = 'removed') = ("removed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_entity_fk" FOREIGN KEY ("org_id","entity_id") REFERENCES "public"."merchant_entities"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- One active row per address in the organisation: the same wallet cannot be watched by two entities at once.
CREATE UNIQUE INDEX "entity_wallets_active_uq" ON "entity_wallets" USING btree ("org_id","network","address") WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX "entity_wallets_entity_idx" ON "entity_wallets" USING btree ("org_id","entity_id");
--> statement-breakpoint
ALTER TABLE entity_wallets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE entity_wallets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON entity_wallets USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY provider_full_grant_read ON entity_wallets FOR SELECT USING (app_provider_full_access(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON entity_wallets AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE POLICY auditor_read ON entity_wallets AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON entity_wallets AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON entity_wallets AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON entity_wallets AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT ON entity_wallets TO clearline_app;
--> statement-breakpoint
CREATE FUNCTION keep_entity_wallet() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.org_id <> OLD.org_id OR NEW.id <> OLD.id OR NEW.entity_id <> OLD.entity_id OR NEW.network <> OLD.network
     OR NEW.address <> OLD.address OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a wallet''s entity, network and address never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'removed' AND (NEW.status <> 'removed' OR NEW.removed_at IS DISTINCT FROM OLD.removed_at) THEN
    RAISE EXCEPTION 'a removed wallet is never restored' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER entity_wallets_keep BEFORE UPDATE ON entity_wallets FOR EACH ROW EXECUTE FUNCTION keep_entity_wallet();
--> statement-breakpoint
CREATE TRIGGER entity_wallets_no_delete BEFORE DELETE ON entity_wallets FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
-- A suspended or deleted self-serve workspace writes nothing (0102), the wallet list included.
CREATE TRIGGER entity_wallets_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON entity_wallets FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
--> statement-breakpoint
-- Add a wallet to an entity. Idempotent: the same active (entity, network, address) returns its id (the label is kept).
CREATE FUNCTION prov_add_entity_wallet(p_entity text, p_network text, p_address text, p_label text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.prov_open_admin_org(); prior public.entity_wallets%ROWTYPE; w uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.merchant_entities WHERE org_id = o AND id = p_entity) THEN PERFORM public.prov_invalid('no such entity in this organisation'); END IF;
  IF p_network NOT IN ('ethereum', 'tron') THEN PERFORM public.prov_invalid('network is ethereum or tron'); END IF;
  IF (p_network = 'ethereum' AND coalesce(p_address, '') !~ '^0x[0-9a-f]{40}$') OR (p_network = 'tron' AND coalesce(p_address, '') !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$') THEN
    PERFORM public.prov_invalid('not a wallet address on that network');
  END IF;
  IF length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 80 THEN PERFORM public.prov_invalid('a label of 1 to 80 characters'); END IF;
  SELECT * INTO prior FROM public.entity_wallets WHERE org_id = o AND network = p_network AND address = p_address AND status = 'active';
  IF FOUND THEN
    IF prior.entity_id = p_entity THEN RETURN prior.id; END IF;
    PERFORM public.prov_invalid('another entity already watches this wallet; nothing changed');
  END IF;
  INSERT INTO public.entity_wallets (org_id, entity_id, network, address, label, status, created_by)
  VALUES (o, p_entity, p_network, p_address, btrim(p_label), 'active', public.app_user_id()) RETURNING id INTO w;
  PERFORM public.prov_audit(o, 'entity_wallet_added', 'entity_wallet', w::text, format('Wallet %s on %s added to entity %s', p_address, p_network, p_entity),
    jsonb_build_object('entityId', p_entity, 'walletId', w, 'network', p_network, 'address', p_address));
  RETURN w;
END $$;
--> statement-breakpoint
-- Stop watching a wallet. Returns true when it removed one, false when there was nothing active to remove.
CREATE FUNCTION prov_remove_entity_wallet(p_wallet uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.prov_open_admin_org(); w public.entity_wallets%ROWTYPE;
BEGIN
  UPDATE public.entity_wallets SET status = 'removed', removed_at = now() WHERE org_id = o AND id = p_wallet AND status = 'active' RETURNING * INTO w;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.prov_audit(o, 'entity_wallet_removed', 'entity_wallet', w.id::text, format('Wallet %s on %s removed from entity %s', w.address, w.network, w.entity_id),
    jsonb_build_object('entityId', w.entity_id, 'walletId', w.id, 'network', w.network, 'address', w.address));
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_add_entity_wallet(text, text, text, text), prov_remove_entity_wallet(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_add_entity_wallet(text, text, text, text), prov_remove_entity_wallet(uuid) TO clearline_provisioning;
