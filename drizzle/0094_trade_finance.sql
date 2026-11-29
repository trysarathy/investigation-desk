-- v1/ledger-grade part 6: documentary trade finance (the module is OFF unless CLEARLINE_TRADE_FINANCE=1). Runs as the
-- schema owner. ADDITIVE ONLY: eight new tables, one trigger function; nothing existing changes.
--
-- A trade case links one documentary trade end to end (parties, the credit's terms, the presented documents, the
-- cross-check findings, the examiner's decisions and the linked payment records), so finance can see whether the
-- documents and the money agree. Clearline never declares a presentation compliant and never triggers a payment:
-- every finding is a POSSIBLE discrepancy that a human document examiner accepts or rejects, with a reason.
--  * Every table is insert-only for the app (SELECT, INSERT; no UPDATE, no DELETE): a new set of terms, a new party
--    or a new upload of a document is a new version; older versions are kept. Deletion of a merchant (owner) removes
--    them with every other organisation table.
--  * Isolation as every organisation table: visible and writable only inside the transaction's organisation, by an
--    active member (merchant_isolation), and the person written as the author must be the session user. The Auditor's
--    RESTRICTIVE policies hide these tables from an Auditor (they are not part of the evidence pack) and refuse its
--    writes. There is no entity_id: a trade case belongs to the organisation (the server refuses entity-scoped members).
--  * Document files go through the existing upload storage (sealed, per organisation); a version records the file's
--    SHA-256 with the algorithm id 'sha256-v1' (an imported file hash, like uploads.content_sha256).
--  * Examiner decisions: one per finding, final, by an active Approver of the organisation who uploaded none of the
--    case's documents (trade_decision_guard, below).

CREATE TABLE trade_cases (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  reference text NOT NULL,
  title text NOT NULL,
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  CONSTRAINT trade_cases_reference_chk CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$'),
  CONSTRAINT trade_cases_title_chk CHECK (length(title) BETWEEN 3 AND 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_cases_reference_uq ON trade_cases (org_id, reference);
--> statement-breakpoint
CREATE TABLE trade_parties (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  role text NOT NULL,
  name text NOT NULL,
  address text,
  country text,
  identifier text,
  source text NOT NULL,
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  CONSTRAINT trade_parties_role_chk CHECK (role IN ('importer', 'exporter', 'issuing_bank', 'advising_bank', 'negotiating_bank', 'carrier', 'insurer', 'chamber_of_commerce')),
  CONSTRAINT trade_parties_source_chk CHECK (source IN ('manual', 'mt700')),
  CONSTRAINT trade_parties_name_chk CHECK (length(name) BETWEEN 1 AND 200 AND (address IS NULL OR length(address) <= 500)
    AND (country IS NULL OR country ~ '^[A-Z]{2}$') AND (identifier IS NULL OR length(identifier) <= 64))
);
--> statement-breakpoint
CREATE INDEX trade_parties_case_idx ON trade_parties (org_id, case_id, role, created_at);
--> statement-breakpoint
CREATE TABLE trade_documents (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  doc_type text NOT NULL,
  version integer NOT NULL,
  original_name text NOT NULL,
  media_type text NOT NULL,
  byte_size integer NOT NULL,
  content_sha256 text NOT NULL,
  hash_algorithm text NOT NULL DEFAULT 'sha256-v1',
  storage_key text NOT NULL,
  encrypted boolean NOT NULL,
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  fields_source text NOT NULL,
  uploaded_by text NOT NULL REFERENCES users(id),
  uploaded_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  CONSTRAINT trade_documents_type_chk CHECK (doc_type IN ('letter_of_credit', 'commercial_invoice', 'bill_of_lading', 'packing_list', 'certificate_of_origin', 'insurance_certificate', 'inspection_certificate', 'bill_of_exchange')),
  CONSTRAINT trade_documents_version_chk CHECK (version >= 1),
  CONSTRAINT trade_documents_name_chk CHECK (length(original_name) BETWEEN 1 AND 120),
  CONSTRAINT trade_documents_media_chk CHECK (media_type IN ('application/pdf', 'image/png', 'image/jpeg', 'application/json', 'text/plain')),
  CONSTRAINT trade_documents_size_chk CHECK (byte_size > 0),
  CONSTRAINT trade_documents_sha_chk CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT trade_documents_alg_chk CHECK (hash_algorithm = 'sha256-v1'),
  CONSTRAINT trade_documents_key_chk CHECK (storage_key ~ '^[0-9a-f]{32}$'),
  CONSTRAINT trade_documents_fields_chk CHECK (jsonb_typeof(fields) = 'object'),
  CONSTRAINT trade_documents_fields_source_chk CHECK (fields_source IN ('file', 'entered', 'mt700'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_documents_version_uq ON trade_documents (org_id, case_id, doc_type, version);
--> statement-breakpoint
CREATE INDEX trade_documents_uploader_idx ON trade_documents (org_id, case_id, uploaded_by);
--> statement-breakpoint
CREATE TABLE trade_lc_terms (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  version integer NOT NULL,
  source text NOT NULL,
  document_id uuid,
  lc_number text,
  issue_date date,
  currency text NOT NULL,
  amount_minor bigint NOT NULL,
  tolerance_plus_pct integer NOT NULL DEFAULT 0,
  tolerance_minus_pct integer NOT NULL DEFAULT 0,
  expiry_date date NOT NULL,
  expiry_place text,
  latest_shipment_date date,
  presentation_period_days integer NOT NULL DEFAULT 21,
  port_of_loading text,
  port_of_discharge text,
  goods_description text,
  quantity numeric(21, 6),
  quantity_unit text,
  required_documents jsonb NOT NULL DEFAULT '[]'::jsonb,
  partial_shipments_allowed boolean,
  transhipment_allowed boolean,
  insurance_cover_pct integer NOT NULL DEFAULT 110,
  tenor text,
  notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  FOREIGN KEY (org_id, document_id) REFERENCES trade_documents(org_id, id),
  CONSTRAINT trade_lc_terms_version_chk CHECK (version >= 1),
  CONSTRAINT trade_lc_terms_source_chk CHECK (source IN ('manual', 'mt700') AND (source = 'mt700') = (document_id IS NOT NULL)),
  CONSTRAINT trade_lc_terms_currency_chk CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT trade_lc_terms_amount_chk CHECK (amount_minor > 0),
  CONSTRAINT trade_lc_terms_tolerance_chk CHECK (tolerance_plus_pct BETWEEN 0 AND 99 AND tolerance_minus_pct BETWEEN 0 AND 99),
  CONSTRAINT trade_lc_terms_period_chk CHECK (presentation_period_days BETWEEN 1 AND 365),
  CONSTRAINT trade_lc_terms_cover_chk CHECK (insurance_cover_pct BETWEEN 100 AND 200),
  CONSTRAINT trade_lc_terms_docs_chk CHECK (jsonb_typeof(required_documents) = 'array' AND jsonb_typeof(notes) = 'array'),
  CONSTRAINT trade_lc_terms_text_chk CHECK ((goods_description IS NULL OR length(goods_description) <= 4000) AND (lc_number IS NULL OR length(lc_number) <= 64))
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_lc_terms_version_uq ON trade_lc_terms (org_id, case_id, version);
--> statement-breakpoint
CREATE TABLE trade_check_runs (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  terms_id uuid NOT NULL,
  presentation_date date,
  document_ids jsonb NOT NULL,
  engine_version text NOT NULL,
  input_sha256 text NOT NULL,
  finding_count integer NOT NULL,
  run_by text NOT NULL REFERENCES users(id),
  run_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  FOREIGN KEY (org_id, terms_id) REFERENCES trade_lc_terms(org_id, id),
  CONSTRAINT trade_check_runs_sha_chk CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT trade_check_runs_count_chk CHECK (finding_count >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_check_runs_input_uq ON trade_check_runs (org_id, case_id, input_sha256);
--> statement-breakpoint
CREATE TABLE trade_findings (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  run_id uuid NOT NULL,
  seq integer NOT NULL,
  code text NOT NULL,
  severity text NOT NULL,
  message text NOT NULL,
  side_a jsonb NOT NULL,
  side_b jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  FOREIGN KEY (org_id, run_id) REFERENCES trade_check_runs(org_id, id),
  CONSTRAINT trade_findings_code_chk CHECK (code ~ '^[A-Z][A-Z_]{2,63}$'),
  CONSTRAINT trade_findings_severity_chk CHECK (severity IN ('high', 'medium', 'low')),
  CONSTRAINT trade_findings_message_chk CHECK (length(message) BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_findings_seq_uq ON trade_findings (org_id, run_id, seq);
--> statement-breakpoint
CREATE TABLE trade_finding_decisions (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  finding_id uuid NOT NULL,
  decision text NOT NULL,
  reason text NOT NULL,
  decided_by text NOT NULL REFERENCES users(id),
  decided_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  FOREIGN KEY (org_id, finding_id) REFERENCES trade_findings(org_id, id),
  CONSTRAINT trade_finding_decisions_decision_chk CHECK (decision IN ('accept', 'reject')),
  CONSTRAINT trade_finding_decisions_reason_chk CHECK (length(reason) BETWEEN 3 AND 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_finding_decisions_one_uq ON trade_finding_decisions (org_id, finding_id);
--> statement-breakpoint
CREATE TABLE trade_case_payments (
  org_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  kind text NOT NULL,
  order_id text,
  bank_line_id text,
  chain_network text,
  chain_tx_hash text,
  chain_log_index integer,
  note text,
  linked_by text NOT NULL REFERENCES users(id),
  linked_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, case_id) REFERENCES trade_cases(org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES invoices(org_id, order_id),
  FOREIGN KEY (org_id, bank_line_id) REFERENCES bank_lines(org_id, line_id),
  CONSTRAINT trade_case_payments_kind_chk CHECK (
    (kind = 'payment' AND order_id IS NOT NULL AND bank_line_id IS NULL AND chain_tx_hash IS NULL)
    OR (kind = 'bank_line' AND bank_line_id IS NOT NULL AND order_id IS NULL AND chain_tx_hash IS NULL)
    OR (kind = 'chain_transfer' AND chain_network IS NOT NULL AND chain_tx_hash IS NOT NULL AND chain_log_index IS NOT NULL AND order_id IS NULL AND bank_line_id IS NULL)),
  CONSTRAINT trade_case_payments_note_chk CHECK (note IS NULL OR length(note) <= 500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_case_payments_once_uq ON trade_case_payments (org_id, case_id, kind, coalesce(order_id, ''), coalesce(bank_line_id, ''), coalesce(chain_network, ''), coalesce(chain_tx_hash, ''), coalesce(chain_log_index, -1));
--> statement-breakpoint

-- The examiner: an active Approver of the organisation who uploaded none of the case's documents, deciding a finding
-- of that same case. (The preparer never approves; the people who uploaded the documents never examine them.)
CREATE FUNCTION trade_decision_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.trade_findings f WHERE f.org_id = NEW.org_id AND f.id = NEW.finding_id AND f.case_id = NEW.case_id) THEN
    RAISE EXCEPTION 'trade_finding_decisions: the finding is not one of this case' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.org_id = NEW.org_id AND m.user_id = NEW.decided_by AND m.role = 'approver' AND m.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'trade_finding_decisions: only an Approver of the organisation examines a finding' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.trade_documents d WHERE d.org_id = NEW.org_id AND d.case_id = NEW.case_id AND d.uploaded_by = NEW.decided_by) THEN
    RAISE EXCEPTION 'trade_finding_decisions: the person who uploaded documents of this case does not examine it' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION trade_decision_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER trade_finding_decisions_guard BEFORE INSERT ON trade_finding_decisions FOR EACH ROW EXECUTE FUNCTION trade_decision_guard();
--> statement-breakpoint

DO $$
DECLARE spec text[];
BEGIN
  FOREACH spec SLICE 1 IN ARRAY ARRAY[
    ['trade_cases', 'created_by'], ['trade_parties', 'created_by'], ['trade_documents', 'uploaded_by'], ['trade_lc_terms', 'created_by'],
    ['trade_check_runs', 'run_by'], ['trade_findings', NULL], ['trade_finding_decisions', 'decided_by'], ['trade_case_payments', 'linked_by']] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', spec[1]);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', spec[1]);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', spec[1]);
    EXECUTE format('CREATE POLICY merchant_isolation ON %I TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id)) WITH CHECK (org_id = app_org_id() AND app_is_member(org_id)%s)',
      spec[1], CASE WHEN spec[2] IS NULL THEN '' ELSE format(' AND %I = app_user_id()', spec[2]) END);
    EXECUTE format('CREATE POLICY auditor_read ON %I AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false)', spec[1]);
    EXECUTE format('CREATE POLICY auditor_no_insert ON %I AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()))', spec[1]);
    EXECUTE format('CREATE POLICY auditor_no_update ON %I AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()))', spec[1]);
    EXECUTE format('CREATE POLICY auditor_no_delete ON %I AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()))', spec[1]);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO clearline_app', spec[1]);
  END LOOP;
END $$;
