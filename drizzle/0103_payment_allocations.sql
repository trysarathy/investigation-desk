-- B1 (platform plan): split payments. Runs as the schema owner. Additive only: one new table, its indexes, one guard
-- function and its trigger, its policies and grants. No existing table or control changes.
--
-- payment_allocations says which part of a payment (a chain transfer) settles which invoice (an order), so one payment
-- can settle several invoices and one invoice can be settled by several payments.
--  * amount_base_units: the part of the transfer, in the token's base units. payment_base_units: the whole transfer.
--  * amount_minor: what that part settles of the invoice, in the invoice's currency (minor units). Never a float.
--  * status: proposed (by a person or as a suggestion a person adopted) → confirmed (by ANOTHER person) → released.
--    proposed → released is allowed too (withdrawn or rejected). A row is never deleted; only those moves change it.
--  * The active parts of one payment (proposed or confirmed) never exceed it: checked by the trigger under a
--    transaction advisory lock per payment, so two people cannot over-allocate it at the same time.
--  * An invoice MAY be allocated more than its amount: that is an overpayment, which the engine reports (B4); it is
--    never silently capped.
--  * Isolation as every organisation table: merchant_isolation, the RESTRICTIVE entity_scope, and the Auditor's
--    RESTRICTIVE policies. The app role may SELECT and INSERT, and UPDATE only the status columns. It never deletes.

CREATE TABLE payment_allocations (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  entity_id text NOT NULL,
  payment_key text NOT NULL,
  payment_base_units numeric(78, 0) NOT NULL,
  order_id text NOT NULL,
  amount_base_units numeric(78, 0) NOT NULL,
  amount_minor numeric(78, 0) NOT NULL,
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'proposed',
  source text NOT NULL DEFAULT 'person',
  reason text NOT NULL,
  proposed_by text NOT NULL REFERENCES users(id),
  proposed_at timestamp with time zone NOT NULL DEFAULT now(),
  confirmed_by text REFERENCES users(id),
  confirmed_at timestamp with time zone,
  released_by text REFERENCES users(id),
  released_at timestamp with time zone,
  release_reason text,
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, entity_id) REFERENCES merchant_entities(org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES invoices(org_id, order_id),
  CONSTRAINT payment_allocations_key_chk CHECK (length(payment_key) BETWEEN 3 AND 400),
  CONSTRAINT payment_allocations_amount_chk CHECK (amount_base_units > 0 AND amount_base_units <= payment_base_units AND amount_minor >= 0),
  CONSTRAINT payment_allocations_currency_chk CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT payment_allocations_status_chk CHECK (status IN ('proposed', 'confirmed', 'released')),
  CONSTRAINT payment_allocations_source_chk CHECK (source IN ('person', 'suggestion')),
  CONSTRAINT payment_allocations_reason_chk CHECK (length(reason) BETWEEN 5 AND 500),
  -- maker-checker: the person who confirms is never the person who proposed
  CONSTRAINT payment_allocations_two_people_chk CHECK (confirmed_by IS NULL OR confirmed_by <> proposed_by),
  CONSTRAINT payment_allocations_state_chk CHECK (
    (status = 'proposed' AND confirmed_at IS NULL AND released_at IS NULL)
    OR (status = 'confirmed' AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND released_at IS NULL)
    OR (status = 'released' AND released_by IS NOT NULL AND released_at IS NOT NULL AND length(coalesce(release_reason, '')) >= 5))
);
--> statement-breakpoint
CREATE UNIQUE INDEX payment_allocations_one_active ON payment_allocations (org_id, payment_key, order_id) WHERE status <> 'released';
--> statement-breakpoint
CREATE INDEX payment_allocations_by_order ON payment_allocations (org_id, order_id) WHERE status <> 'released';
--> statement-breakpoint
CREATE INDEX payment_allocations_by_entity ON payment_allocations (org_id, entity_id, status);
--> statement-breakpoint
CREATE FUNCTION payment_allocation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  used numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ALLOCATION_IMMUTABLE: an allocation is released, never deleted' USING ERRCODE = 'P0001'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.org_id, NEW.id, NEW.entity_id, NEW.payment_key, NEW.payment_base_units, NEW.order_id, NEW.amount_base_units, NEW.amount_minor, NEW.currency, NEW.source, NEW.reason, NEW.proposed_by, NEW.proposed_at)
        IS DISTINCT FROM (OLD.org_id, OLD.id, OLD.entity_id, OLD.payment_key, OLD.payment_base_units, OLD.order_id, OLD.amount_base_units, OLD.amount_minor, OLD.currency, OLD.source, OLD.reason, OLD.proposed_by, OLD.proposed_at)
      OR NOT ((OLD.status = 'proposed' AND NEW.status IN ('confirmed', 'released')) OR (OLD.status = 'confirmed' AND NEW.status = 'released'))
      OR (OLD.status = 'confirmed' AND (NEW.confirmed_by, NEW.confirmed_at) IS DISTINCT FROM (OLD.confirmed_by, OLD.confirmed_at)) THEN
      RAISE EXCEPTION 'ALLOCATION_IMMUTABLE: an allocation only moves proposed → confirmed → released' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> 'proposed' THEN RAISE EXCEPTION 'ALLOCATION_IMMUTABLE: an allocation is recorded as proposed' USING ERRCODE = 'P0001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.org_id::text || '|allocation|' || NEW.payment_key));
  SELECT coalesce(sum(a.amount_base_units), 0) INTO used FROM public.payment_allocations a
   WHERE a.org_id = NEW.org_id AND a.payment_key = NEW.payment_key AND a.status <> 'released';
  IF used + NEW.amount_base_units > NEW.payment_base_units THEN
    RAISE EXCEPTION 'ALLOCATION_EXCEEDS_PAYMENT: % of % base units of this payment are already allocated; % more is too much', used, NEW.payment_base_units, NEW.amount_base_units USING ERRCODE = 'P0001';
  END IF;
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
GRANT UPDATE (status, confirmed_by, confirmed_at, released_by, released_at, release_reason) ON payment_allocations TO clearline_app;
--> statement-breakpoint
-- the self-serve write guard every organisation table carries (0102 created it for the tables that existed then)
CREATE TRIGGER payment_allocations_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON public.payment_allocations FOR EACH STATEMENT EXECUTE FUNCTION public.self_serve_writable();
