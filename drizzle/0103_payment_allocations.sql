-- feat/split-payments: one payment can pay several invoices, and several payments can pay one invoice. Runs as the
-- schema owner. Additive only: one new table with its guard trigger, policies and grants; the approval request kind
-- 'merchant_allocation' joins the existing maker-checker (approval_requests + approval_decisions and their triggers).
--
-- payment_allocations: a part of a provider payment (provider_payment_records) allocated to an invoice, in the
-- invoice's currency minor units. Nothing here moves money; nothing is allocated automatically.
--  * status 'draft'     : saved by a maker (created_by), editable; a set of drafts per payment is the proposal
--          'awaiting_approval' : the drafts submitted as one approval request (approval_request_id)
--          'approved'   : decided 'approve' by a different person (approved_by <> created_by, enforced here AND by the
--                         approval_decisions trigger)
--          'rejected' / 'removed' : closed (a rejected request, or replaced by a newer set); kept as history
--  * rule_id names how the set was formed: M4.split.sum (suggested by the split search) or M4.split.manual.
--  * Isolation as every organisation table: merchant_isolation, the RESTRICTIVE entity_scope, and the Auditor's
--    RESTRICTIVE policies (hidden from an Auditor; never written by one). The app role never deletes.

CREATE TABLE payment_allocations (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  entity_id text NOT NULL,
  provider_payment_id text NOT NULL,
  order_id text NOT NULL,
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  rule_id text NOT NULL,
  explanation text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  created_by text NOT NULL REFERENCES users(id),
  approved_by text REFERENCES users(id),
  approval_request_id uuid,
  decision_reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  approved_at timestamp with time zone,
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, entity_id) REFERENCES merchant_entities(org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES invoices(org_id, order_id),
  FOREIGN KEY (org_id, provider_payment_id) REFERENCES provider_payment_records(org_id, provider_payment_id),
  CONSTRAINT payment_allocations_amount_chk CHECK (amount_minor > 0),
  CONSTRAINT payment_allocations_cur_chk CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT payment_allocations_rule_chk CHECK (rule_id IN ('M4.split.sum', 'M4.split.manual')),
  CONSTRAINT payment_allocations_explanation_chk CHECK (length(explanation) BETWEEN 3 AND 4000),
  CONSTRAINT payment_allocations_status_chk CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'rejected', 'removed')),
  -- maker-checker on the row itself: an approved allocation names its approver, who is not its maker
  CONSTRAINT payment_allocations_checker_chk CHECK ((approved_by IS NULL) = (approved_at IS NULL) AND (status <> 'approved' OR approved_by IS NOT NULL)),
  CONSTRAINT payment_allocations_not_maker_chk CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT payment_allocations_request_chk CHECK (status NOT IN ('awaiting_approval', 'approved', 'rejected') OR approval_request_id IS NOT NULL)
);
--> statement-breakpoint
-- one live allocation per (payment, invoice) in each stage
CREATE UNIQUE INDEX payment_allocations_one_open ON payment_allocations (org_id, provider_payment_id, order_id) WHERE status IN ('draft', 'awaiting_approval');
--> statement-breakpoint
CREATE UNIQUE INDEX payment_allocations_one_approved ON payment_allocations (org_id, provider_payment_id, order_id) WHERE status = 'approved';
--> statement-breakpoint
CREATE INDEX payment_allocations_by_order ON payment_allocations (org_id, order_id) WHERE status = 'approved';
--> statement-breakpoint
CREATE INDEX payment_allocations_by_payment ON payment_allocations (org_id, provider_payment_id);
--> statement-breakpoint
-- What an allocation was never changes; only its status moves forward (and an approval is recorded once).
CREATE FUNCTION payment_allocation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payment_allocations is append-only: an allocation is removed by status, never deleted' USING ERRCODE = 'P0001'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'ALLOCATION_NOT_DRAFT: an allocation is created as a draft, never approved' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.created_by IS DISTINCT FROM public.app_user_id() THEN
      RAISE EXCEPTION 'an allocation is recorded only for the signed-in user' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.org_id, NEW.id, NEW.entity_id, NEW.provider_payment_id, NEW.order_id, NEW.amount_minor, NEW.currency, NEW.rule_id, NEW.explanation, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.org_id, OLD.id, OLD.entity_id, OLD.provider_payment_id, OLD.order_id, OLD.amount_minor, OLD.currency, OLD.rule_id, OLD.explanation, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'ALLOCATION_IMMUTABLE: an allocation''s payment, invoice, amount and maker never change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status IN ('rejected', 'removed') THEN RAISE EXCEPTION 'ALLOCATION_CLOSED: this allocation is %', OLD.status USING ERRCODE = 'P0001'; END IF;
  IF NOT ((OLD.status = 'draft' AND NEW.status IN ('awaiting_approval', 'removed'))
       OR (OLD.status = 'awaiting_approval' AND NEW.status IN ('approved', 'rejected', 'removed'))
       OR (OLD.status = 'approved' AND NEW.status = 'removed')
       OR OLD.status = NEW.status) THEN
    RAISE EXCEPTION 'ALLOCATION_TRANSITION: % cannot become %', OLD.status, NEW.status USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status = 'approved' AND OLD.status <> 'approved' THEN
    -- the approval must be recorded by a different approver in the existing maker-checker (approval_decisions)
    IF NOT EXISTS (SELECT 1 FROM public.approval_decisions d JOIN public.approval_requests r ON r.org_id = d.org_id AND r.id = d.request_id
                    WHERE d.org_id = NEW.org_id AND d.request_id = NEW.approval_request_id AND d.decision = 'approve'
                      AND d.decided_by = NEW.approved_by AND r.subject_kind = 'merchant_allocation' AND r.subject_id = NEW.provider_payment_id) THEN
      RAISE EXCEPTION 'MAKER_CHECKER: an allocation is approved only with a second person''s approve decision' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF OLD.approved_by IS NOT NULL AND NEW.approved_by IS DISTINCT FROM OLD.approved_by THEN
    RAISE EXCEPTION 'ALLOCATION_IMMUTABLE: an approval is recorded once' USING ERRCODE = 'P0001';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION payment_allocation_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION payment_allocation_guard();
--> statement-breakpoint
ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_allocations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON payment_allocations FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON payment_allocations TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON payment_allocations AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE POLICY auditor_read ON payment_allocations AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON payment_allocations AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON payment_allocations AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON payment_allocations AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON payment_allocations TO clearline_app;
--> statement-breakpoint
GRANT UPDATE (status, approved_by, approval_request_id, decision_reason, approved_at, updated_at) ON payment_allocations TO clearline_app;
--> statement-breakpoint
-- The existing maker-checker gains the kind 'merchant_allocation' (subject_id = the provider payment ID).
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_kind_chk;
--> statement-breakpoint
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_kind_chk CHECK (subject_kind IN ('investigation_resolution', 'merchant_writeoff', 'merchant_resolution', 'merchant_allocation'));
--> statement-breakpoint
-- A scoped member sees an allocation request only when they can see an allocation of that payment (as write-offs and
-- resolutions follow their subject). Same predicate as 0053 plus the new kind.
ALTER POLICY entity_scope ON approval_requests
  USING ((SELECT app_entity_scope()) IS NULL OR (approval_requests.subject_kind NOT IN ('merchant_writeoff', 'merchant_resolution', 'merchant_allocation')
       OR (approval_requests.subject_kind = 'merchant_writeoff' AND EXISTS (SELECT 1 FROM writeoff_proposals p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_resolution' AND EXISTS (SELECT 1 FROM recon_exceptions p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_allocation' AND EXISTS (SELECT 1 FROM payment_allocations p WHERE p.org_id = approval_requests.org_id AND p.provider_payment_id = approval_requests.subject_id))))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR (approval_requests.subject_kind NOT IN ('merchant_writeoff', 'merchant_resolution', 'merchant_allocation')
       OR (approval_requests.subject_kind = 'merchant_writeoff' AND EXISTS (SELECT 1 FROM writeoff_proposals p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_resolution' AND EXISTS (SELECT 1 FROM recon_exceptions p WHERE p.org_id = approval_requests.org_id AND p.id = approval_requests.subject_id))
       OR (approval_requests.subject_kind = 'merchant_allocation' AND EXISTS (SELECT 1 FROM payment_allocations p WHERE p.org_id = approval_requests.org_id AND p.provider_payment_id = approval_requests.subject_id))));
--> statement-breakpoint
-- Like every org-scoped table (0102): no write in a deleted or suspended self-serve workspace.
CREATE TRIGGER payment_allocations_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON payment_allocations FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
