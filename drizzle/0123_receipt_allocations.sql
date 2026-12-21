-- v4 P3: a payment that reached the company's own wallet with no provider record (a "receipt") can be matched to an
-- invoice through the same two-person flow as a provider payment (0103). Runs as the schema owner. Additive only.
--
-- payment_allocations.provider_payment_id stays the payment's name. For a receipt it is
-- 'onchain:<network>:<tx hash>:<log index>' and the receipt_* columns point at the stored chain transfer. The foreign
-- key to provider_payment_records moves to a generated column that is NULL for a receipt, so a provider payment is
-- still always a real record.
-- The dollar value is never assumed from the token: value_rate is the rate used (invoice currency per one token), with
-- its source and its time. It is kept on the allocation, so the approver decides that exact rate and it changes nothing
-- else in the workspace.
ALTER TABLE payment_allocations
  ADD COLUMN receipt_network text, ADD COLUMN receipt_tx_hash text, ADD COLUMN receipt_log_index integer,
  ADD COLUMN value_rate numeric(24, 10), ADD COLUMN value_rate_source text, ADD COLUMN value_rate_at timestamp with time zone,
  ADD COLUMN provider_record_id text GENERATED ALWAYS AS (CASE WHEN receipt_network IS NULL THEN provider_payment_id END) STORED;
--> statement-breakpoint
ALTER TABLE payment_allocations ADD CONSTRAINT payment_allocations_receipt_chk CHECK (
  num_nonnulls(receipt_network, receipt_tx_hash, receipt_log_index, value_rate, value_rate_source, value_rate_at) IN (0, 6)
  AND (receipt_network IS NULL OR (provider_payment_id = 'onchain:' || receipt_network || ':' || receipt_tx_hash || ':' || receipt_log_index::text
    AND value_rate > 0 AND length(value_rate_source) BETWEEN 3 AND 200)));
--> statement-breakpoint
ALTER TABLE payment_allocations DROP CONSTRAINT payment_allocations_org_id_provider_payment_id_fkey;
--> statement-breakpoint
ALTER TABLE payment_allocations ADD CONSTRAINT payment_allocations_payment_fk FOREIGN KEY (org_id, provider_record_id) REFERENCES provider_payment_records(org_id, provider_payment_id);
--> statement-breakpoint
-- A receipt is allocated, and approved, only while the chain itself shows the transfer as final. A provider's claim
-- about a transfer is not the chain's fact. (Rows are seen under the caller's own row-level security.)
CREATE FUNCTION payment_allocation_receipt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.receipt_network IS NULL OR NOT (TG_OP = 'INSERT' OR (NEW.status IN ('awaiting_approval', 'approved') AND NEW.status IS DISTINCT FROM OLD.status)) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chain_transfers c WHERE c.org_id = NEW.org_id AND c.network = NEW.receipt_network AND c.tx_hash = NEW.receipt_tx_hash
                   AND c.log_index = NEW.receipt_log_index AND c.source <> 'provider_export' AND c.finalised) THEN
    RAISE EXCEPTION 'RECEIPT_NOT_FINAL: the chain does not show this transfer as final' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION payment_allocation_receipt_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_receipt_guard BEFORE INSERT OR UPDATE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION payment_allocation_receipt_guard();
