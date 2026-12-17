-- v3 Step 2 (docs/DECISIONS.md B6): issuer freeze reads are stored as chain reads, so they inherit chain_reads'
-- row-level security, sealed (encrypted) address, append-only triggers, monthly partitions, retention and erasure.
--  * purpose: 'transfers' (every existing row: the default) or 'issuer_freeze'.
--  * an issuer_freeze row names the token contract it asked and the answer: freeze_status frozen / not_frozen when the
--    read succeeded (status 'ok'), NULL when it failed (status 'unavailable': "could not check", never "not frozen").
--  * transfer reads never carry a token contract or a freeze status.
-- Runs as the schema owner. chain_reads is partitioned: ADD COLUMN on the parent reaches every partition.
ALTER TABLE "chain_reads" ADD COLUMN "purpose" text DEFAULT 'transfers' NOT NULL;
--> statement-breakpoint
ALTER TABLE "chain_reads" ADD COLUMN "token_contract" text;
--> statement-breakpoint
ALTER TABLE "chain_reads" ADD COLUMN "freeze_status" text;
--> statement-breakpoint
ALTER TABLE "chain_reads" ADD CONSTRAINT "chain_reads_purpose_chk" CHECK (
  ("purpose" = 'transfers' AND "token_contract" IS NULL AND "freeze_status" IS NULL)
  OR ("purpose" = 'issuer_freeze' AND "address" IS NOT NULL AND "token_contract" IS NOT NULL AND length("token_contract") <= 120
      AND (("status" = 'ok' AND "freeze_status" IN ('frozen','not_frozen')) OR ("status" = 'unavailable' AND "freeze_status" IS NULL)))
);
