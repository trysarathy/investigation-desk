-- v4 M7 part 6 (founder brief §1, M7: more networks on one adapter), decision B171. APPROVAL-ONLY: the continuous
-- reader's store can keep TRON transfers. TRON's transaction id is 64 lowercase hex WITHOUT 0x (the same text the
-- per-check reader keeps, so one transfer is one fact whichever reader saw it first); block hashes stay 0x as TRON's
-- JSON-RPC gives them. Only TRON's chain id (728126428, checked in src/lib/clearline/chain-ingest/tron-source.ts) may
-- hold such an id; every other chain keeps 0x ids exactly as before.
--   * chain_streams_due is NOT changed: no TRON wallet is read by the scheduled pass until it is wired in behind its
--     own switch, off until the founder turns it on.
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
ALTER TABLE "chain_events" DROP CONSTRAINT "chain_events_hash_chk";
--> statement-breakpoint
ALTER TABLE "chain_events" ADD CONSTRAINT "chain_events_hash_chk" CHECK (("tx_hash" ~ '^0x[0-9a-f]{64}$' OR ("chain_id" = 728126428 AND "tx_hash" ~ '^[0-9a-f]{64}$')) AND "block_hash" ~ '^0x[0-9a-f]{64}$' AND "log_index" >= 0 AND "block_number" >= 0);
