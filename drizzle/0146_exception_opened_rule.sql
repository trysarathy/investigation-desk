-- v4 M2, decision B236 (docs/LATER.md B214): the rule an exception was raised under, kept on the exception itself, so
-- a closed exception still reads "Underpaid" or "Wrong token" (mockup 05) instead of the rule its payment matched with
-- later. Written by the run each time it raises the exception; never changed when the exception closes. Rows from
-- before this migration keep null and show the payment's current rule, as before (no backfill: the rule an old
-- exception was raised under is not stored anywhere, and it is never guessed). Expand only: one nullable column.
ALTER TABLE "recon_exceptions" ADD COLUMN "exception_rule_id" text;
--> statement-breakpoint
ALTER TABLE "recon_exceptions" ADD CONSTRAINT "recon_exceptions_rule_chk" CHECK ("exception_rule_id" IS NULL OR length("exception_rule_id") BETWEEN 3 AND 120);
