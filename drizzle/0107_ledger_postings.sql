-- feat/xero-part2: what Clearline POSTED to a connected Xero organisation (docs/POSTING_RULES.md §0, approved
-- 2026-12-08), one row per journal proposal and ledger organisation: the posting log. Runs as the schema owner.
-- A row holds ids, hashes, statuses and a plain-English error only: never a token, never a ledger response body.
--  * idempotency_key: one per posting; each Xero call carries <key>-<part> as its Idempotency-Key, so a retry never
--    creates a second record. parts: [{kind, ref, amount, idempotencyKey, externalId|null}], an externalId set once.
--  * status: refused (checks failed, nothing sent), sending, posted, failed, partly_posted (some records are in Xero,
--    one failed). Any status may move to another (Retry) except posted, which is final.
--  * sent_to_xero: set the first time the posting reaches "sending" and never cleared. From then on Xero may hold a
--    record of it (an answer can be lost), so the journal is never also sent as a draft journal (ledger_journal_drafts)
--    or put in the export file. The two ways of writing a journal to Xero exclude each other under one advisory lock
--    per (organisation, Xero organisation, journal), so two people pressing both buttons at once still send it once.
--  * Isolation as every organisation table with an entity: merchant_isolation, the RESTRICTIVE entity_scope, and the
--    Auditor's RESTRICTIVE policies (hidden from an Auditor; never written by one). The app role never deletes.
CREATE TABLE "ledger_postings" (
	"org_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"ledger_tenant_id" text NOT NULL,
	"entity_id" text NOT NULL,
	"proposal_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_sha256" text,
	"posting_rules_version" text,
	"status" text NOT NULL,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_code" text,
	"error" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"sent_to_xero" boolean DEFAULT false NOT NULL,
	CONSTRAINT "ledger_postings_pk" PRIMARY KEY("org_id","id"),
	CONSTRAINT "ledger_postings_status_chk" CHECK ("status" in ('refused','sending','posted','failed','partly_posted')),
	CONSTRAINT "ledger_postings_posted_chk" CHECK (("status" = 'posted') = ("posted_at" is not null)),
	CONSTRAINT "ledger_postings_key_chk" CHECK ("idempotency_key" ~ '^cl-xp-[0-9a-f]{40}$' and ("request_sha256" is null or "request_sha256" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "ledger_postings_error_chk" CHECK (("error" is null or length("error") <= 500) and ("error_code" is null or "error_code" ~ '^[A-Z0-9_]{1,60}$'))
);
--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_connection_fk" FOREIGN KEY ("org_id","connection_id") REFERENCES "public"."ledger_connections"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_proposal_fk" FOREIGN KEY ("org_id","proposal_id") REFERENCES "public"."merchant_journal_proposals"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- A journal is posted to one Xero organisation at most once, whichever connection carried it.
CREATE UNIQUE INDEX "ledger_postings_once_uq" ON "ledger_postings" USING btree ("org_id","ledger_tenant_id","proposal_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_postings_key_uq" ON "ledger_postings" USING btree ("org_id","idempotency_key");
--> statement-breakpoint
ALTER TABLE ledger_postings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ledger_postings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON ledger_postings USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON ledger_postings AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE POLICY auditor_read ON ledger_postings AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON ledger_postings AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON ledger_postings AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON ledger_postings AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ledger_postings TO clearline_app;
--> statement-breakpoint
-- What a posting is never changes; its status only moves forward, and a Xero id, once recorded, is never changed.
CREATE FUNCTION keep_ledger_posting() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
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
  IF OLD.status = 'posted' THEN
    RAISE EXCEPTION 'a posted ledger posting is final' USING ERRCODE = 'check_violation';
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
CREATE TRIGGER ledger_postings_keep BEFORE UPDATE ON ledger_postings FOR EACH ROW EXECUTE FUNCTION keep_ledger_posting();
--> statement-breakpoint
CREATE TRIGGER ledger_postings_no_delete BEFORE DELETE ON ledger_postings FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
-- the self-serve write guard every organisation table carries (drizzle/0102): a suspended or deleted self-serve
-- workspace posts nothing
CREATE TRIGGER ledger_postings_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON ledger_postings FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
--> statement-breakpoint
-- One way into Xero per journal: a posting (Payments + a DRAFT manual journal) or a draft journal, never both.
CREATE FUNCTION ledger_send_once() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'ledger_postings' THEN
    IF NEW.status = 'sending' THEN
      NEW.sent_to_xero := true;
      PERFORM pg_advisory_xact_lock(hashtextextended('ledger-send|' || NEW.org_id || '|' || NEW.ledger_tenant_id || '|' || NEW.proposal_id, 0));
      IF EXISTS (SELECT 1 FROM ledger_journal_drafts d WHERE d.org_id = NEW.org_id AND d.ledger_tenant_id = NEW.ledger_tenant_id AND d.proposal_id = NEW.proposal_id) THEN
        RAISE EXCEPTION 'LEDGER_SEND_ONCE: journal % was already written to this Xero organisation as a draft journal', NEW.proposal_id USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended('ledger-send|' || NEW.org_id || '|' || NEW.ledger_tenant_id || '|' || NEW.proposal_id, 0));
    IF EXISTS (SELECT 1 FROM ledger_postings p WHERE p.org_id = NEW.org_id AND p.ledger_tenant_id = NEW.ledger_tenant_id AND p.proposal_id = NEW.proposal_id AND p.sent_to_xero) THEN
      RAISE EXCEPTION 'LEDGER_SEND_ONCE: journal % was already posted to this Xero organisation', NEW.proposal_id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION ledger_send_once() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER ledger_postings_send_once BEFORE INSERT OR UPDATE ON ledger_postings FOR EACH ROW EXECUTE FUNCTION ledger_send_once();
--> statement-breakpoint
CREATE TRIGGER ledger_journal_drafts_send_once BEFORE INSERT ON ledger_journal_drafts FOR EACH ROW EXECUTE FUNCTION ledger_send_once();
