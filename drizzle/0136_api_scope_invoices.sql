-- v4 M5 (decision B133): a fourth API key scope, invoices:read, for GET /v1/invoices. Only the scope list widens; a key's
-- scopes still never change once created (the trigger of 0116 is untouched), so no existing key gains it.
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_chk";
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_scopes_chk" CHECK (cardinality("scopes") between 1 and 4 AND "scopes" <@ ARRAY['transfers:read','matches:read','exceptions:read','invoices:read']::text[]);
