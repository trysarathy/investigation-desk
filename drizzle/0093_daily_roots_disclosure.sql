-- v1 ledger-grade, parts 4, 5 and 7: signed daily Merkle roots per organisation, per-record disclosure salts (selective
-- disclosure of one payment) and signed approval statements. Runs as the schema owner. ADDITIVE ONLY: new tables, an
-- index, new functions; nothing existing changes.
--
-- daily_merkle_roots: one row per computed root snapshot of an organisation's UTC day. The leaves (one function,
--   merkle_daily_leaves, so later kinds such as trade documents stored through the upload storage are added in one
--   place) are, ordered by (ord_at, kind, ref) bytewise:
--     audit       every audit event chained that day (ref = chain_index, value = the event's chain hash); events
--                 written before 0092 by their own `at` (ref = the legacy chain index)
--     file        every imported file (uploads row) created that day (ref = upload id, value = its content SHA-256)
--     disclosure  every disclosure commitment created that day (ref = disclosure id, value = the salted commitment)
--     trade_document  every stored trade document version created that day (ref = its id, value = its content_sha256),
--                 once the trade_documents table exists (part 6, a later migration; checked at call time)
--   Leaf hash = SHA-256(0x00 || "clearline-leaf-v1" || F(kind) || F(ref) || F(value)), node = SHA-256(0x01 || l || r),
--   the tree as RFC 6962 (src/lib/clearline/merkle.ts). The statement is the exact canonical JSON that was signed
--   (Ed25519, CLEARLINE_PACK_SIGNING_KEY) or, without a key, NULL signature and key_id 'unsigned' (never pretended).
--   A day may get several snapshots (a root asked for before the day ended covers fewer leaves); each is kept.
--   Hashes only. The runtime role reads its own organisation's roots; roots are written through merkle_root_record()
--   by the app and by the worker (the jobs login seals finished days; it has no privilege on the table). Append-only.
-- record_disclosures: the per-record random salt and the exact record text behind a shared proof. Only inside the
--   organisation (forced RLS; an Auditor and other organisations never see a salt). Append-only.
-- approval_statements: the signed statement of an approval decision (who, what, amount, when, rule/version, session
--   and second-factor time), stored with the decision. Append-only.

CREATE INDEX audit_events_chained_at_idx ON audit_events (org_id, chained_at) WHERE chained_at IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "daily_merkle_roots" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
	"org_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"day" date NOT NULL,
	"root" text NOT NULL,
	"leaf_count" integer NOT NULL,
	"tree_alg" text DEFAULT 'merkle-sha256-rfc6962-v1' NOT NULL,
	"leaf_alg" text DEFAULT 'clearline-leaf-v1' NOT NULL,
	"statement" text NOT NULL,
	"signature" text,
	"sig_alg" text,
	"key_id" text DEFAULT 'unsigned' NOT NULL,
	"computed_by" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_merkle_roots_uq" UNIQUE ("org_id", "day", "root", "key_id"),
	CONSTRAINT "daily_merkle_roots_root_chk" CHECK ("root" ~ '^[0-9a-f]{64}$' AND "leaf_count" >= 0),
	CONSTRAINT "daily_merkle_roots_by_chk" CHECK ("computed_by" IN ('job', 'on_demand')),
	CONSTRAINT "daily_merkle_roots_sig_chk" CHECK (("signature" IS NULL AND "sig_alg" IS NULL AND "key_id" = 'unsigned') OR ("signature" IS NOT NULL AND "sig_alg" IS NOT NULL AND "key_id" <> 'unsigned'))
);
--> statement-breakpoint
CREATE INDEX daily_merkle_roots_day_idx ON daily_merkle_roots (org_id, day, computed_at);
--> statement-breakpoint
CREATE TABLE "record_disclosures" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"record_kind" text NOT NULL,
	"record_id" text NOT NULL,
	"record_text" text NOT NULL,
	"salt" text NOT NULL,
	"commitment" text NOT NULL,
	"hash_alg" text DEFAULT 'disclosure-sha256-v1' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("org_id", "id"),
	CONSTRAINT "record_disclosures_kind_chk" CHECK ("record_kind" IN ('payment')),
	CONSTRAINT "record_disclosures_hex_chk" CHECK ("salt" ~ '^[0-9a-f]{64}$' AND "commitment" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE INDEX record_disclosures_record_idx ON record_disclosures (org_id, record_kind, record_id, created_at);
--> statement-breakpoint
CREATE TABLE "approval_statements" (
	"org_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"statement_sha256" text NOT NULL,
	"hash_alg" text DEFAULT 'sha256-v1' NOT NULL,
	"signature" text,
	"sig_alg" text,
	"key_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("org_id", "decision_id"),
	CONSTRAINT "approval_statements_decision_fk" FOREIGN KEY ("org_id", "decision_id") REFERENCES "approval_decisions"("org_id", "id"),
	CONSTRAINT "approval_statements_sha_chk" CHECK ("statement_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "approval_statements_sig_chk" CHECK (("signature" IS NULL AND "sig_alg" IS NULL AND "key_id" IS NULL) OR ("signature" IS NOT NULL AND "sig_alg" IS NOT NULL AND "key_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TRIGGER daily_merkle_roots_append_only BEFORE UPDATE OR DELETE ON daily_merkle_roots FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER record_disclosures_append_only BEFORE UPDATE OR DELETE ON record_disclosures FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER approval_statements_append_only BEFORE UPDATE OR DELETE ON approval_statements FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint

ALTER TABLE daily_merkle_roots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE daily_merkle_roots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE record_disclosures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE record_disclosures FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE approval_statements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE approval_statements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON daily_merkle_roots, record_disclosures, approval_statements FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON daily_merkle_roots TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
-- an Auditor may read the roots (hashes only: they check the packs they are given against them), never write them
CREATE POLICY auditor_read ON daily_merkle_roots AS RESTRICTIVE FOR SELECT TO clearline_app USING (true);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON daily_merkle_roots AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON daily_merkle_roots AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON daily_merkle_roots AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON daily_merkle_roots TO clearline_app;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON record_disclosures TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id) AND created_by = app_user_id());
--> statement-breakpoint
CREATE POLICY auditor_read ON record_disclosures AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON record_disclosures AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON record_disclosures AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON record_disclosures AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON record_disclosures TO clearline_app;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON approval_statements TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id))
  WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY auditor_read ON approval_statements AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON approval_statements AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON approval_statements AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON approval_statements AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON approval_statements TO clearline_app;
--> statement-breakpoint

-- The one place the day's leaves are collected (hashes only). An active member of the organisation in context, the
-- jobs login and the owner may call it; it sees every leaf of the day whatever the caller's own row visibility, so the
-- root is the same for everyone (a leaf is a hash: it reveals no content).
-- Trade documents (ledger-grade part 6, a later migration: trade_documents, one row per stored version with its
-- content_sha256) are a fourth leaf kind, 'trade_document'. The table may not exist yet (it is created after this
-- migration), so both functions look for it, and for the columns they read, at call time and add it only then.
CREATE FUNCTION merkle_trade_documents_ready() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_regclass('public.trade_documents') IS NOT NULL
    AND (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = to_regclass('public.trade_documents') AND NOT a.attisdropped
         AND a.attname IN ('org_id', 'id', 'content_sha256', 'uploaded_at')) = 4
$$;
--> statement-breakpoint
CREATE FUNCTION merkle_daily_leaves(p_org uuid, p_day date) RETURNS TABLE (kind text, ref text, value text, ord_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lo timestamptz := (p_day::timestamp AT TIME ZONE 'UTC'); hi timestamptz := ((p_day + 1)::timestamp AT TIME ZONE 'UTC'); q text;
BEGIN
  IF NOT ((p_org = public.app_org_id() AND public.app_is_member(p_org)) OR pg_has_role(session_user, 'clearline_jobs', 'MEMBER')
          OR pg_has_role(session_user, 'clearline_owner', 'MEMBER')) THEN
    RAISE EXCEPTION 'merkle_daily_leaves: not allowed for this organisation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  q := $q$
    SELECT 'audit'::text AS kind, e.chain_index::text AS ref, e.hash AS value, e.chained_at AS ord_at FROM public.audit_events e
      WHERE e.org_id = $1 AND e.chain_index IS NOT NULL AND e.chained_at >= $2 AND e.chained_at < $3
    UNION ALL
    SELECT 'audit', l.chain_index::text, l.hash, e.at FROM public.audit_chain_legacy l JOIN public.audit_events e ON e.org_id = l.org_id AND e.seq = l.seq
      WHERE l.org_id = $1 AND e.at >= $2 AND e.at < $3
    UNION ALL
    SELECT 'file', u.id::text, u.content_sha256, u.created_at FROM public.uploads u WHERE u.org_id = $1 AND u.created_at >= $2 AND u.created_at < $3
    UNION ALL
    SELECT 'disclosure', d.id::text, d.commitment, d.created_at FROM public.record_disclosures d WHERE d.org_id = $1 AND d.created_at >= $2 AND d.created_at < $3$q$;
  IF public.merkle_trade_documents_ready() THEN
    q := q || $q$
    UNION ALL
    SELECT 'trade_document', x.id::text, x.content_sha256, x.uploaded_at FROM public.trade_documents x WHERE x.org_id = $1 AND x.uploaded_at >= $2 AND x.uploaded_at < $3$q$;
  END IF;
  RETURN QUERY EXECUTE 'SELECT q.kind, q.ref, q.value, q.ord_at FROM (' || q || ') q ORDER BY q.ord_at, q.kind COLLATE "C", q.ref COLLATE "C"' USING p_org, lo, hi;
END $$;
--> statement-breakpoint
-- The worker's list of (organisation, day) in [p_from, p_to] whose leaves no stored root covers yet (jobs login only).
CREATE FUNCTION merkle_days_pending(p_from date, p_to date) RETURNS TABLE (org_id uuid, day date, leaf_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lo timestamptz := (p_from::timestamp AT TIME ZONE 'UTC'); hi timestamptz := ((p_to + 1)::timestamp AT TIME ZONE 'UTC'); q text;
BEGIN
  q := $q$
    SELECT e.org_id, (e.chained_at AT TIME ZONE 'UTC')::date AS day FROM public.audit_events e WHERE e.chain_index IS NOT NULL AND e.chained_at >= $1 AND e.chained_at < $2
    UNION ALL SELECT e.org_id, (e.at AT TIME ZONE 'UTC')::date FROM public.audit_chain_legacy l JOIN public.audit_events e ON e.org_id = l.org_id AND e.seq = l.seq WHERE e.at >= $1 AND e.at < $2
    UNION ALL SELECT u.org_id, (u.created_at AT TIME ZONE 'UTC')::date FROM public.uploads u WHERE u.created_at >= $1 AND u.created_at < $2
    UNION ALL SELECT d.org_id, (d.created_at AT TIME ZONE 'UTC')::date FROM public.record_disclosures d WHERE d.created_at >= $1 AND d.created_at < $2$q$;
  IF public.merkle_trade_documents_ready() THEN
    q := q || $q$
    UNION ALL SELECT x.org_id, (x.uploaded_at AT TIME ZONE 'UTC')::date FROM public.trade_documents x WHERE x.uploaded_at >= $1 AND x.uploaded_at < $2$q$;
  END IF;
  RETURN QUERY EXECUTE 'WITH q AS (' || q || '), c AS (SELECT q.org_id, q.day, count(*) AS n FROM q GROUP BY q.org_id, q.day)
    SELECT c.org_id, c.day, c.n FROM c
    WHERE NOT EXISTS (SELECT 1 FROM public.daily_merkle_roots r WHERE r.org_id = c.org_id AND r.day = c.day AND r.leaf_count = c.n)
    ORDER BY c.day, c.org_id' USING lo, hi;
END $$;
--> statement-breakpoint
-- Store a computed root (or find the identical one already stored) and return the stored row. The one write path for
-- the app and for the worker: the jobs login has no privilege on the table itself. Same callers as merkle_daily_leaves
-- (an Auditor may not write). The signature is checked by every verifier against the published key, not here.
CREATE FUNCTION merkle_root_record(p_org uuid, p_day date, p_root text, p_leaf_count integer, p_statement text, p_signature text, p_sig_alg text,
  p_key_id text, p_computed_by text, p_computed_at timestamptz) RETURNS TABLE (id uuid, statement text, signature text, sig_alg text, key_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT ((p_org = public.app_org_id() AND public.app_is_member(p_org) AND NOT public.app_is_auditor()) OR pg_has_role(session_user, 'clearline_jobs', 'MEMBER')
          OR pg_has_role(session_user, 'clearline_owner', 'MEMBER')) THEN
    RAISE EXCEPTION 'merkle_root_record: not allowed for this organisation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.daily_merkle_roots (org_id, day, root, leaf_count, statement, signature, sig_alg, key_id, computed_by, computed_at)
    VALUES (p_org, p_day, p_root, p_leaf_count, p_statement, p_signature, p_sig_alg, coalesce(p_key_id, 'unsigned'), p_computed_by, p_computed_at)
    ON CONFLICT ON CONSTRAINT daily_merkle_roots_uq DO NOTHING;
  RETURN QUERY SELECT r.id, r.statement, r.signature, r.sig_alg, r.key_id FROM public.daily_merkle_roots r
    WHERE r.org_id = p_org AND r.day = p_day AND r.root = p_root AND r.key_id = coalesce(p_key_id, 'unsigned');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION merkle_trade_documents_ready(), merkle_daily_leaves(uuid, date), merkle_days_pending(date, date),
  merkle_root_record(uuid, date, text, integer, text, text, text, text, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION merkle_daily_leaves(uuid, date), merkle_root_record(uuid, date, text, integer, text, text, text, text, text, timestamptz) TO clearline_app, clearline_jobs;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION merkle_days_pending(date, date) TO clearline_jobs;
