-- v4 M3b (decision B129): an invoice's due date as the orders file gives it (an optional "Due date" column), so Invoices
-- and Reports > Aging can say "N d overdue" without an accounting system. Nullable: older rows and files without the
-- column stay without one (never guessed). Dates only, like ledger_invoices.due_on. No new grant: the app role already
-- inserts and reads invoices.
ALTER TABLE "invoices" ADD COLUMN "due_on" date;
