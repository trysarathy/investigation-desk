-- ledger-grade part 2 (chain finality and the oracle problem). Runs as the schema owner. ADDITIVE ONLY: nullable
-- columns and CHECK constraints that every existing row satisfies (all new columns are NULL on existing rows). No
-- table, policy, grant, trigger or function changes: both tables keep their RLS, forced RLS and grants as they are,
-- and keep_chain_fact (0009) still refuses any change to a transfer's facts (amount, addresses, token, source, time).
--
-- chain_transfers (one row per chain fact):
--   source_count          how many independent chain data sources agreed on this fact (tx hash, token contract,
--                         amount, from, to, block) when it was last read: 1 or 2. NULL = stored before this migration
--                         (shown as 1 source, never assumed to be two).
--   second_evidence_source / second_evidence_host
--                         the second source of a two-source read (host only, never a path, query or key).
--   finality_rule         the policy the reader applied: 'finalized_checkpoint' (Ethereum), 'solidified' (TRON) or
--                         'depth' (any other network). NULL = before this migration.
-- chain_reads (append-only read log, partitioned by month; a column added to the parent is added to every partition):
--   source_count / second_host  the same, per read.
ALTER TABLE chain_transfers ADD COLUMN source_count integer, ADD COLUMN second_evidence_source text, ADD COLUMN second_evidence_host text, ADD COLUMN finality_rule text;
--> statement-breakpoint
ALTER TABLE chain_transfers ADD CONSTRAINT chain_transfers_source_count_chk CHECK (source_count IS NULL OR source_count BETWEEN 1 AND 2);
--> statement-breakpoint
ALTER TABLE chain_transfers ADD CONSTRAINT chain_transfers_second_source_chk CHECK ((second_evidence_host IS NULL OR source_count = 2) AND (second_evidence_host IS NULL) = (second_evidence_source IS NULL));
--> statement-breakpoint
ALTER TABLE chain_transfers ADD CONSTRAINT chain_transfers_finality_rule_chk CHECK (finality_rule IS NULL OR finality_rule IN ('finalized_checkpoint', 'solidified', 'depth'));
--> statement-breakpoint
ALTER TABLE chain_reads ADD COLUMN source_count integer, ADD COLUMN second_host text;
--> statement-breakpoint
ALTER TABLE chain_reads ADD CONSTRAINT chain_reads_source_count_chk CHECK (source_count IS NULL OR source_count BETWEEN 1 AND 2);
