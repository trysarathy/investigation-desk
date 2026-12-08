-- Platform plan C2: ledger OAuth tokens sealed under the organisation's KMS data key ("ce1.<version>.<body>", the
-- field-encryption format) as well as the old CLEARLINE_LEDGER_TOKEN_KEY format ("v1."), which still opens until each
-- token is next refreshed. A token is still never stored in the clear.
ALTER TABLE ledger_connections DROP CONSTRAINT ledger_connections_sealed_chk;
--> statement-breakpoint
ALTER TABLE ledger_connections ADD CONSTRAINT ledger_connections_sealed_chk CHECK (
  coalesce(access_token_sealed, 'v1.') ~ '^(v1\.|ce1\.[1-9][0-9]*\.)'
  AND coalesce(refresh_token_sealed, 'v1.') ~ '^(v1\.|ce1\.[1-9][0-9]*\.)'
  AND coalesce(pending_tokens_sealed, 'v1.') ~ '^(v1\.|ce1\.[1-9][0-9]*\.)'
);
