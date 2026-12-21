-- v4 P3 (B100): an exchange rate typed into Clearline values every payment of its day, so it is recorded only after a
-- second person approves it. The existing maker-checker gains the kind 'merchant_rate' (subject_id names the entity, the
-- pair and the instant; the payload holds the rate and its source). A scoped member sees only requests of their entities:
-- same predicate as 0103 plus the new kind.
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_chk;
--> statement-breakpoint
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_chk CHECK (subject_kind IN ('investigation_resolution', 'merchant_writeoff', 'merchant_resolution', 'merchant_allocation', 'merchant_rate'));
--> statement-breakpoint
ALTER POLICY entity_scope ON approval_requests
  USING ((SELECT app_entity_scope()) IS NULL OR (approval_requests.subject_kind NOT IN ('merchant_writeoff', 'merchant_resolution', 'merchant_allocation', 'merchant_rate')
       OR (approval_requests.subject_kind = 'merchant_writeoff' AND EXISTS (SELECT 1 FROM writeoff_proposals p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_resolution' AND EXISTS (SELECT 1 FROM recon_exceptions p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_allocation' AND EXISTS (SELECT 1 FROM payment_allocations p WHERE p.org_id = approval_requests.org_id AND p.provider_payment_id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_rate' AND (approval_requests.payload ->> 'entityId') = ANY ((SELECT app_entity_scope())::text[]))))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR (approval_requests.subject_kind NOT IN ('merchant_writeoff', 'merchant_resolution', 'merchant_allocation', 'merchant_rate')
       OR (approval_requests.subject_kind = 'merchant_writeoff' AND EXISTS (SELECT 1 FROM writeoff_proposals p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_resolution' AND EXISTS (SELECT 1 FROM recon_exceptions p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_allocation' AND EXISTS (SELECT 1 FROM payment_allocations p WHERE p.org_id = approval_requests.org_id AND p.provider_payment_id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_rate' AND (approval_requests.payload ->> 'entityId') = ANY ((SELECT app_entity_scope())::text[]))));
