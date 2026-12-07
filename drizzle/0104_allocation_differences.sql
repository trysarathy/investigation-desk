-- B4 (platform plan): split payments get typed differences. Runs as the schema owner. Only widens one CHECK: the
-- differences table accepts three more types; no row or other control changes.
--  * allocation_remainder: part of a payment, or of an invoice, left after the confirmed allocations.
--  * over_allocated: confirmed allocations settle more than the invoice.
--  * allocation_open: an allocation proposed and not confirmed within the allowed days.
ALTER TABLE "differences" DROP CONSTRAINT "differences_type_chk";
--> statement-breakpoint
ALTER TABLE "differences" ADD CONSTRAINT "differences_type_chk" CHECK (type in ('sender_side_fee','underpayment','overpayment','requote_after_expiry','rate_difference','provider_fee','refund_netted','timing_prior_batch','timing_next_batch','held_by_provider','partial_payment_open','unexplained','price_token_mismatch','price_token_amount','allocation_remainder','over_allocated','allocation_open'));
