-- v4 M7 part 10 (founder brief §1, M7: more networks on one adapter), decision B175. APPROVAL-ONLY: an Admin may list a
-- Solana receiving wallet for an entity. Since 0141 `entity_wallets` already accepts a Solana account (base58, 32 to 44
-- characters); only the provisioning function refused it. The database cannot see the app's switches, so the app offers
-- Solana in the Wallets form only while the scheduled pass would follow it (CLEARLINE_CHAIN_SOLANA=1 and
-- CLEARLINE_CHAIN_STREAM_SOLANA=1, B174); the app also checks the address decodes to 32 bytes (Solana's docs: "Each
-- account has a unique 32-byte address", https://solana.com/docs/core/accounts; the RPC takes it "as base-58 encoded
-- string", https://solana.com/docs/rpc/http/getsignaturesforaddress, both read 24 Dec 2026).
-- Ethereum and TRON are unchanged. Clearline reads these addresses on chain; it never holds keys or moves funds.
CREATE OR REPLACE FUNCTION prov_add_entity_wallet(p_entity text, p_network text, p_address text, p_label text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.prov_open_admin_org(); prior public.entity_wallets%ROWTYPE; w uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.merchant_entities WHERE org_id = o AND id = p_entity) THEN PERFORM public.prov_invalid('no such entity in this organisation'); END IF;
  IF p_network NOT IN ('ethereum', 'tron', 'solana') THEN PERFORM public.prov_invalid('network is ethereum, tron or solana'); END IF;
  IF (p_network = 'ethereum' AND coalesce(p_address, '') !~ '^0x[0-9a-f]{40}$') OR (p_network = 'tron' AND coalesce(p_address, '') !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')
     OR (p_network = 'solana' AND coalesce(p_address, '') !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$') THEN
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
REVOKE ALL ON FUNCTION prov_add_entity_wallet(text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_add_entity_wallet(text, text, text, text) TO clearline_provisioning;
