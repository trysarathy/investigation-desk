-- v4 M6 (B115): taking back what Clearline posted to Xero (brief: "reversible from Clearline's side"). One person asks
-- for a posting to be reversed, with a reason; a DIFFERENT Approver approves that exact request (the existing
-- maker-checker, approval_requests kind 'ledger_reversal', subject_id = the posting's id, payload with its entity).
-- Only then does Clearline send Xero's take-back requests (drizzle/../api.ts, B114) for every record of the posting.
--  * reversal: [{idempotencyKey, ledgerStatus, at}], one entry per record Xero confirmed as DELETED or VOIDED; an entry,
--    once written, never changes, so a Retry sends only what is not taken back yet.
--  * status 'reversed': every record of the posting is taken back. Reached only from 'posted', and final. While a
--    posting is 'posted', nothing about it may change except its reversal entries and this one step.
--  * A reversed journal is not posted again under the same posting (the unique index of 0107 stays); a correction is
--    a new journal. Same isolation as 0107; the Auditor never writes.
ALTER TABLE ledger_postings ADD COLUMN "reversal" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE ledger_postings ADD COLUMN "reversed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE ledger_postings DROP CONSTRAINT ledger_postings_status_chk;
--> statement-breakpoint
ALTER TABLE ledger_postings ADD CONSTRAINT ledger_postings_status_chk CHECK ("status" in ('refused','sending','posted','failed','partly_posted','reversed'));
--> statement-breakpoint
ALTER TABLE ledger_postings DROP CONSTRAINT ledger_postings_posted_chk;
--> statement-breakpoint
ALTER TABLE ledger_postings ADD CONSTRAINT ledger_postings_posted_chk CHECK (("status" in ('posted','reversed')) = ("posted_at" is not null) and ("status" = 'reversed') = ("reversed_at" is not null));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION keep_ledger_posting() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o jsonb;
  n jsonb;
BEGIN
  IF NEW.org_id <> OLD.org_id OR NEW.id <> OLD.id OR NEW.connection_id <> OLD.connection_id OR NEW.ledger_tenant_id <> OLD.ledger_tenant_id OR NEW.entity_id <> OLD.entity_id
     OR NEW.proposal_id <> OLD.proposal_id OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a ledger posting''s journal, ledger and key never change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.sent_to_xero AND NOT NEW.sent_to_xero THEN
    RAISE EXCEPTION 'a posting that reached Xero stays marked as sent' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'reversed' THEN
    RAISE EXCEPTION 'a reversed ledger posting is final' USING ERRCODE = 'check_violation';
  END IF;
  -- a recorded take-back entry never changes or goes away
  FOR o IN SELECT * FROM jsonb_array_elements(OLD.reversal) LOOP
    SELECT r INTO n FROM jsonb_array_elements(NEW.reversal) r WHERE r->>'idempotencyKey' = o->>'idempotencyKey';
    IF n IS NULL OR n <> o THEN
      RAISE EXCEPTION 'a recorded reversal never changes' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  IF OLD.status = 'posted' THEN
    IF NEW.status NOT IN ('posted', 'reversed') OR NEW.parts <> OLD.parts OR NEW.request_sha256 IS DISTINCT FROM OLD.request_sha256
       OR NEW.posting_rules_version IS DISTINCT FROM OLD.posting_rules_version OR NEW.posted_at <> OLD.posted_at OR NEW.attempts <> OLD.attempts
       OR NEW.error_code IS DISTINCT FROM OLD.error_code OR NEW.error IS DISTINCT FROM OLD.error THEN
      RAISE EXCEPTION 'a posted ledger posting is final; it can only be reversed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'reversed' AND EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.parts) p WHERE p->>'externalId' IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.reversal) r WHERE r->>'idempotencyKey' = p->>'idempotencyKey')) THEN
      RAISE EXCEPTION 'a posting is reversed only when every record of it is taken back' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.status = 'reversed' OR jsonb_array_length(NEW.reversal) > 0 THEN
    RAISE EXCEPTION 'only a posted ledger posting can be reversed' USING ERRCODE = 'check_violation';
  END IF;
  -- once Xero holds any record of it, what was sent (the request) never changes, and a recorded Xero id stays
  IF NEW.request_sha256 IS DISTINCT FROM OLD.request_sha256 AND EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.parts) p WHERE p->>'externalId' IS NOT NULL) THEN
    RAISE EXCEPTION 'a posting Xero holds records of never changes' USING ERRCODE = 'check_violation';
  END IF;
  FOR o IN SELECT * FROM jsonb_array_elements(OLD.parts) LOOP
    IF o->>'externalId' IS NOT NULL THEN
      SELECT p INTO n FROM jsonb_array_elements(NEW.parts) p WHERE p->>'idempotencyKey' = o->>'idempotencyKey';
      IF n IS NULL OR n->>'externalId' IS DISTINCT FROM o->>'externalId' THEN
        RAISE EXCEPTION 'a recorded Xero id never changes' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END LOOP;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION keep_ledger_posting() FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_chk;
--> statement-breakpoint
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_chk CHECK (subject_kind IN ('investigation_resolution', 'merchant_writeoff', 'merchant_resolution', 'merchant_allocation', 'merchant_rate', 'ledger_reversal'));
--> statement-breakpoint
-- A scoped member sees only reversal requests of their entities: same predicate as 0125 plus the new kind.
ALTER POLICY entity_scope ON approval_requests
  USING ((SELECT app_entity_scope()) IS NULL OR (approval_requests.subject_kind NOT IN ('merchant_writeoff', 'merchant_resolution', 'merchant_allocation', 'merchant_rate', 'ledger_reversal')
       OR (approval_requests.subject_kind = 'merchant_writeoff' AND EXISTS (SELECT 1 FROM writeoff_proposals p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_resolution' AND EXISTS (SELECT 1 FROM recon_exceptions p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_allocation' AND EXISTS (SELECT 1 FROM payment_allocations p WHERE p.org_id = approval_requests.org_id AND p.provider_payment_id = approval_requests.subject_id))
       OR (approval_requests.subject_kind IN ('merchant_rate', 'ledger_reversal') AND (approval_requests.payload ->> 'entityId') = ANY ((SELECT app_entity_scope())::text[]))))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR (approval_requests.subject_kind NOT IN ('merchant_writeoff', 'merchant_resolution', 'merchant_allocation', 'merchant_rate', 'ledger_reversal')
       OR (approval_requests.subject_kind = 'merchant_writeoff' AND EXISTS (SELECT 1 FROM writeoff_proposals p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_resolution' AND EXISTS (SELECT 1 FROM recon_exceptions p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_allocation' AND EXISTS (SELECT 1 FROM payment_allocations p WHERE p.org_id = approval_requests.org_id AND p.provider_payment_id = approval_requests.subject_id))
       OR (approval_requests.subject_kind IN ('merchant_rate', 'ledger_reversal') AND (approval_requests.payload ->> 'entityId') = ANY ((SELECT app_entity_scope())::text[]))));
