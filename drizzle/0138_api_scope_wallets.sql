-- v4 M5 (decision B139): a fifth API key scope, wallets:read, for GET /v1/wallets. Only the scope list widens; a key's
-- scopes still never change once created (the trigger of 0116 is untouched), so no existing key gains it.
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_chk";
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_scopes_chk" CHECK (cardinality("scopes") between 1 and 5 AND "scopes" <@ ARRAY['transfers:read','matches:read','exceptions:read','invoices:read','wallets:read']::text[]);
