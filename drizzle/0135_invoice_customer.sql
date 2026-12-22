-- v4 M3b (decision B131): an invoice's customer as the orders file gives it (an optional "Customer" column), so Invoices
-- can name the customer without an accounting system. A customer name is a customer reference, so it is stored like
-- ledger_invoices.contact (field encryption, docs/security/ENCRYPTION_V1.md, expand phase): the plaintext column and its
-- sealed copy customer_enc (AES-256-GCM under the organisation's data key). Both are written on insert only: the sealed
-- copy is guarded like every other sealed column (only key maintenance re-seals it, never removes it), and the plaintext
-- never changes once written, so a read can never see two copies that disagree unless someone changed one outside the app.
-- Nullable: older rows and files without the column stay without one (never guessed). No new grant.
ALTER TABLE "invoices" ADD COLUMN "customer" text, ADD COLUMN "customer_enc" text;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_chk" CHECK ((customer IS NULL OR char_length(customer) BETWEEN 1 AND 500)
  AND (customer IS NOT NULL OR customer_enc IS NULL) AND (customer_enc IS NULL OR customer_enc ~ '^ce1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+$'));
--> statement-breakpoint
CREATE FUNCTION refuse_invoice_customer_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.customer IS DISTINCT FROM OLD.customer THEN
    RAISE EXCEPTION 'an invoice''s customer is written once, with the invoice' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION refuse_invoice_customer_change() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER invoices_customer_immutable BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION refuse_invoice_customer_change();
--> statement-breakpoint
CREATE TRIGGER invoices_sealed_guard BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION guard_sealed_update('customer_enc', '', '');
