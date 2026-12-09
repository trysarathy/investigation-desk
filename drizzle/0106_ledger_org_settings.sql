-- Platform plan C2: the ledger organisation's timezone (IANA name; null when unknown), read from Xero's Organisation
-- when connecting; posting dates use it (POSTING_RULES.md §11.1 P3). The account map also takes the accounts only
-- posting uses (realised FX, rounding) and unrealised FX, which the engine's journals already name.
ALTER TABLE ledger_connections ADD COLUMN org_timezone text;
--> statement-breakpoint
ALTER TABLE ledger_connections ADD CONSTRAINT ledger_connections_timezone_chk CHECK (org_timezone IS NULL OR org_timezone ~ '^(UTC|[A-Z][A-Za-z_]+/[A-Za-z_/]+)$');
--> statement-breakpoint
ALTER TABLE ledger_account_maps DROP CONSTRAINT ledger_account_maps_account_chk;
--> statement-breakpoint
ALTER TABLE ledger_account_maps ADD CONSTRAINT ledger_account_maps_account_chk CHECK (clearline_account in ('provider_clearing','accounts_receivable','customer_overpayments','payment_shortfall_expense','requote_rate_difference','payment_processing_fees','sales_refunds','bank','unrealised_fx','realised_fx','rounding'));
