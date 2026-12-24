-- v4 M7 part 8 (founder brief §1, M7: more networks on one adapter), decision B173. APPROVAL-ONLY: the continuous
-- reader's store can keep Solana transfers. A Solana transaction id is its base58 signature (64 bytes: 64 to 88
-- characters) and a block hash is the slot's base58 blockhash (32 bytes: 32 to 44 characters), the same text the
-- per-check reader keeps (src/lib/clearline/merchant/chain/solana.ts, isSolanaSignature), so one transfer is one fact
-- whichever reader saw it first. Only Clearline's Solana stream id (5459788, SOLANA_CHAIN_ID in
-- src/lib/clearline/chain-ingest/solana-source.ts) may hold such ids; TRON (B171) and every other chain are unchanged.
--   * chain_streams_due is NOT changed: no Solana wallet is read by the scheduled pass (B124: a live read must first
--     measure what a busy wallet costs), so nothing is read until that is done and it is wired in behind its own switch.
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
ALTER TABLE "chain_events" DROP CONSTRAINT "chain_events_hash_chk";
--> statement-breakpoint
ALTER TABLE "chain_events" ADD CONSTRAINT "chain_events_hash_chk" CHECK ((("chain_id" <> 5459788 AND "tx_hash" ~ '^0x[0-9a-f]{64}$' AND "block_hash" ~ '^0x[0-9a-f]{64}$') OR ("chain_id" = 728126428 AND "tx_hash" ~ '^[0-9a-f]{64}$' AND "block_hash" ~ '^0x[0-9a-f]{64}$') OR ("chain_id" = 5459788 AND "tx_hash" ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' AND "block_hash" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$')) AND "log_index" >= 0 AND "block_number" >= 0);
--> statement-breakpoint
-- A watched wallet may be a Solana account (base58 of 32 bytes: 32 to 44 characters, as isSolanaAddress in
-- src/lib/clearline/merchant/chain/solana.ts), so its stream has a wallet to belong to. prov_add_entity_wallet is NOT
-- changed: nobody can list a Solana wallet yet; that comes with the Wallets form, behind the same switch as the pass.
ALTER TABLE "entity_wallets" DROP CONSTRAINT "entity_wallets_network_chk";
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_network_chk" CHECK ("network" in ('ethereum','tron','base','arbitrum_one','polygon','solana'));
--> statement-breakpoint
ALTER TABLE "entity_wallets" DROP CONSTRAINT "entity_wallets_address_chk";
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_address_chk" CHECK (("network" in ('ethereum','base','arbitrum_one','polygon') AND "address" ~ '^0x[0-9a-f]{40}$' AND "address" <> '0x0000000000000000000000000000000000000000')
  OR ("network" = 'tron' AND "address" ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')
  OR ("network" = 'solana' AND "address" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'));
