-- v4 M1/M7 contract step, decision B199 (expand, then contract; docs/ops/DEPLOY_AND_ROLLBACK.md). 0140 (B172) added the
-- three-argument chain_streams_due(timestamp, integer, text[]) that takes the networks switched on in this deployment, and
-- kept the two-argument form only for code still running the previous release. Every release since 0140 calls the
-- three-argument form only (src/server/chain-ingest.ts), so the two-argument form is dropped here. The three-argument
-- form, its grant to clearline_jobs and every table are NOT changed. Read-only on chain: no keys, no funds moved.
-- migration-lint: allow drop chain_streams_due -- only the two-argument overload; the three-argument one the code calls stays
DROP FUNCTION IF EXISTS chain_streams_due(timestamp with time zone, integer);
