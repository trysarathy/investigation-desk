-- v4 P3 (B99): a payment to the company's own wallet, matched by two people, is booked to its own account, so
-- provider clearing still nets to zero for every settled batch. The account map takes that account too. Additive only.
ALTER TABLE ledger_account_maps DROP CONSTRAINT ledger_account_maps_account_chk;
--> statement-breakpoint
ALTER TABLE ledger_account_maps ADD CONSTRAINT ledger_account_maps_account_chk CHECK (clearline_account in ('provider_clearing','accounts_receivable','customer_overpayments','payment_shortfall_expense','requote_rate_difference','payment_processing_fees','sales_refunds','bank','unrealised_fx','realised_fx','rounding','own_wallet_clearing'));
