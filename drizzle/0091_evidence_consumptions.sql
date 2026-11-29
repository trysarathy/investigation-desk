-- v1/ledger-grade part 3: single-use evidence (UTXO-style). Runs as the schema owner. Additive only: one new table, its
-- indexes, two guard functions and their triggers, its policies and grants. No existing table or control changes.
--
-- evidence_consumptions is the consumption ledger: every piece of evidence (a chain transfer, a bank line, a provider
-- settlement line) is consumed ONCE, by exactly one consumer (a payment = an order, or a settlement batch for the bank
-- line that settles the batch as a whole), or split across named consumers in parts that sum EXACTLY to its amount.
--  * share 'whole': amount = evidence_amount. At most one active whole row per evidence (unique partial index
--    evidence_consumptions_one_whole): a second full consumption is impossible.
--  * share 'part': amount < evidence_amount. The active parts of one evidence must sum exactly to evidence_amount at
--    commit (deferred constraint trigger evidence_consumptions_exact), and never exceed it at any moment (immediate
--    trigger evidence_consumptions_guard, which also refuses any consumption of evidence another consumer holds, with
--    the holder named: "EVIDENCE_ALREADY_CONSUMED: This bank line (L-1) already settles batch B-1").
--  * A row is never deleted or changed: it is RELEASED (released_at set once) when a re-run re-decides its consumer and
--    the consumer no longer uses the evidence. A released row stays as history.
--  * The guard functions are SECURITY DEFINER (the owner reads every row of the organisation, past an entity scope, so a
--    member scoped to one entity cannot consume evidence a payment of another entity holds) and take a transaction
--    advisory lock per evidence, so two concurrent runs cannot both consume it.
--  * Isolation as every organisation table: merchant_isolation, the RESTRICTIVE entity_scope (it has an entity_id), and
--    the Auditor's RESTRICTIVE policies (hidden from an Auditor, as every table outside the evidence pack; never written).
--  * The app role may SELECT and INSERT, and UPDATE only the release columns. It never deletes.

CREATE TABLE evidence_consumptions (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  entity_id text NOT NULL,
  evidence_kind text NOT NULL,
  evidence_key text NOT NULL,
  evidence_amount numeric(78, 0) NOT NULL,
  share text NOT NULL DEFAULT 'whole',
  consumer_kind text NOT NULL,
  consumer_id text NOT NULL,
  amount numeric(78, 0) NOT NULL,
  run_id uuid,
  created_by text,
  reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  released_at timestamp with time zone,
  released_by_run_id uuid,
  released_by text,
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, entity_id) REFERENCES merchant_entities(org_id, id),
  CONSTRAINT evidence_consumptions_kind_chk CHECK (evidence_kind IN ('chain_transfer', 'bank_line', 'settlement_payment_line', 'settlement_batch_line')),
  CONSTRAINT evidence_consumptions_consumer_chk CHECK (consumer_kind IN ('payment', 'settlement_batch') AND length(consumer_id) BETWEEN 1 AND 200),
  CONSTRAINT evidence_consumptions_key_chk CHECK (length(evidence_key) BETWEEN 1 AND 400),
  CONSTRAINT evidence_consumptions_share_chk CHECK ((share = 'whole' AND amount = evidence_amount) OR (share = 'part' AND amount < evidence_amount)),
  CONSTRAINT evidence_consumptions_amount_chk CHECK (amount > 0 AND evidence_amount > 0),
  CONSTRAINT evidence_consumptions_origin_chk CHECK (run_id IS NOT NULL OR created_by IS NOT NULL),
  CONSTRAINT evidence_consumptions_release_chk CHECK (released_at IS NOT NULL OR (released_by_run_id IS NULL AND released_by IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX evidence_consumptions_one_whole ON evidence_consumptions (org_id, evidence_kind, evidence_key) WHERE released_at IS NULL AND share = 'whole';
--> statement-breakpoint
CREATE UNIQUE INDEX evidence_consumptions_one_per_consumer ON evidence_consumptions (org_id, evidence_kind, evidence_key, consumer_kind, consumer_id) WHERE released_at IS NULL;
--> statement-breakpoint
CREATE INDEX evidence_consumptions_active_by_entity ON evidence_consumptions (org_id, entity_id) WHERE released_at IS NULL;
--> statement-breakpoint
CREATE FUNCTION evidence_consumption_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  noun text;
  holders text;
  amounts numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'evidence_consumptions is append-only: a consumption is released, never deleted' USING ERRCODE = 'P0001'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL
      OR (NEW.org_id, NEW.id, NEW.entity_id, NEW.evidence_kind, NEW.evidence_key, NEW.evidence_amount, NEW.share, NEW.consumer_kind, NEW.consumer_id, NEW.amount, NEW.run_id, NEW.created_by, NEW.reason, NEW.created_at)
        IS DISTINCT FROM (OLD.org_id, OLD.id, OLD.entity_id, OLD.evidence_kind, OLD.evidence_key, OLD.evidence_amount, OLD.share, OLD.consumer_kind, OLD.consumer_id, OLD.amount, OLD.run_id, OLD.created_by, OLD.reason, OLD.created_at) THEN
      RAISE EXCEPTION 'EVIDENCE_CONSUMPTION_IMMUTABLE: a consumption is only released, once' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.released_at IS NOT NULL THEN RAISE EXCEPTION 'EVIDENCE_CONSUMPTION_IMMUTABLE: a consumption is recorded active' USING ERRCODE = 'P0001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.org_id::text || '|evidence|' || NEW.evidence_kind || '|' || NEW.evidence_key));
  noun := CASE NEW.evidence_kind WHEN 'chain_transfer' THEN 'chain transfer' WHEN 'bank_line' THEN 'bank line' WHEN 'settlement_payment_line' THEN 'settlement line' ELSE 'settlement batch line' END;
  -- any active consumption of it by another consumer refuses a whole one; a whole one (or another amount) refuses a part
  SELECT string_agg(CASE c.consumer_kind WHEN 'payment' THEN c.consumer_id ELSE 'batch ' || c.consumer_id END, ', ' ORDER BY c.consumer_kind, c.consumer_id)
    INTO holders
    FROM public.evidence_consumptions c
   WHERE c.org_id = NEW.org_id AND c.evidence_kind = NEW.evidence_kind AND c.evidence_key = NEW.evidence_key AND c.released_at IS NULL
     AND (NEW.share = 'whole' OR c.share = 'whole' OR c.evidence_amount <> NEW.evidence_amount);
  IF holders IS NOT NULL THEN
    RAISE EXCEPTION 'EVIDENCE_ALREADY_CONSUMED: This % (%) already settles %', noun, NEW.evidence_key, holders USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(sum(c.amount), 0) INTO amounts FROM public.evidence_consumptions c
   WHERE c.org_id = NEW.org_id AND c.evidence_kind = NEW.evidence_kind AND c.evidence_key = NEW.evidence_key AND c.released_at IS NULL;
  IF amounts + NEW.amount > NEW.evidence_amount THEN
    RAISE EXCEPTION 'EVIDENCE_SPLIT_NOT_EXACT: the parts of this % (%) would sum to % of %', noun, NEW.evidence_key, amounts + NEW.amount, NEW.evidence_amount USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION evidence_consumption_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER evidence_consumptions_guard BEFORE INSERT OR UPDATE OR DELETE ON evidence_consumptions FOR EACH ROW EXECUTE FUNCTION evidence_consumption_guard();
--> statement-breakpoint
CREATE FUNCTION evidence_consumption_exact() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n integer;
  total numeric;
  whole integer;
  want numeric;
BEGIN
  -- at commit: the active parts of this evidence (if any) are at least two and sum exactly to its amount
  SELECT count(*) FILTER (WHERE c.share = 'part'), coalesce(sum(c.amount) FILTER (WHERE c.share = 'part'), 0), count(*) FILTER (WHERE c.share = 'whole'), max(c.evidence_amount)
    INTO n, total, whole, want
    FROM public.evidence_consumptions c
   WHERE c.org_id = NEW.org_id AND c.evidence_kind = NEW.evidence_kind AND c.evidence_key = NEW.evidence_key AND c.released_at IS NULL;
  IF n > 0 AND (whole > 0 OR n < 2 OR total <> want) THEN
    RAISE EXCEPTION 'EVIDENCE_SPLIT_NOT_EXACT: the named parts of % % sum to % of %; a split must sum exactly', NEW.evidence_kind, NEW.evidence_key, total, want USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION evidence_consumption_exact() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER evidence_consumptions_exact AFTER INSERT OR UPDATE ON evidence_consumptions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION evidence_consumption_exact();
--> statement-breakpoint
-- What other entities of the caller's organisation hold of the given evidence, so a run of one entity refuses (as an
-- exception, before writing) what the guard trigger would refuse at insert. Only the caller's own organisation and only
-- for an active member (as merchant_isolation); a holder in an entity outside the caller's entity scope is named only as
-- "a payment outside your entities" (consumer_id NULL), never by its id.
CREATE FUNCTION evidence_held_elsewhere(p_entity text, p_kinds text[], p_keys text[])
  RETURNS TABLE (evidence_kind text, evidence_key text, evidence_amount numeric, share text, consumer_kind text, consumer_id text, amount numeric)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.evidence_kind, c.evidence_key, c.evidence_amount, c.share, c.consumer_kind,
         CASE WHEN (SELECT public.app_entity_scope()) IS NULL OR c.entity_id = ANY ((SELECT public.app_entity_scope())::text[]) THEN c.consumer_id END,
         c.amount
    FROM public.evidence_consumptions c
    JOIN unnest(p_kinds, p_keys) AS k(kind, key) ON c.evidence_kind = k.kind AND c.evidence_key = k.key
   WHERE c.org_id = public.app_org_id() AND public.app_is_member(c.org_id) AND NOT public.app_is_auditor() AND c.entity_id <> p_entity AND c.released_at IS NULL
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION evidence_held_elsewhere(text, text[], text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION evidence_held_elsewhere(text, text[], text[]) TO clearline_app;
--> statement-breakpoint
ALTER TABLE evidence_consumptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE evidence_consumptions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON evidence_consumptions FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON evidence_consumptions TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON evidence_consumptions AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE POLICY auditor_read ON evidence_consumptions AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON evidence_consumptions AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON evidence_consumptions AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON evidence_consumptions AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON evidence_consumptions TO clearline_app;
--> statement-breakpoint
GRANT UPDATE (released_at, released_by_run_id, released_by) ON evidence_consumptions TO clearline_app;
