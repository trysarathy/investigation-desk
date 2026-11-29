-- v1 ledger-grade, part 4 (tamper-evident records) and part 7 (crypto-agility): the audit log becomes a hash chain per
-- organisation. Runs as the schema owner. ADDITIVE ONLY: new nullable columns, new tables, new functions, one new
-- BEFORE INSERT trigger; no existing row is changed and no existing policy, grant or trigger is relaxed.
--
-- Every audit event inserted from now on (engine, server, auth, provisioning, webhooks: every path, because it is a
-- trigger) gets, per organisation:
--   chain_index  1, 2, 3 … (no gaps; unique per organisation)
--   prev_hash    the hash of the entry before it (64 hex; 32 zero bytes before the first)
--   hash         SHA-256(prev_hash bytes || canonical event bytes), 64 hex
--   hash_alg     'audit-chain-sha256-v1' (verification dispatches on it, docs/CRYPTO_AGILITY.md)
--   chained_at   clock_timestamp() when it was chained (the day its daily Merkle root covers)
-- The trigger serialises the organisation's inserts with pg_advisory_xact_lock, so two concurrent writers never fork
-- the chain; the unique index makes a fork impossible even under REPEATABLE READ (one of them fails instead).
--
-- Canonical event bytes (src/lib/clearline/integrity/audit-chain.ts reproduces them byte for byte):
--   utf8("clearline-audit-event-v1"), then for each field in this order
--     org_id, chain_index, seq, engine_id, source, actor_user_id, action, entity_type, entity_id, summary, at,
--     chained_at, details
--   the field encoded as 0x00 when NULL, else 0x01 || uint32 big-endian byte length || UTF-8 bytes, where
--     org_id is the lowercase uuid text; chain_index and seq are decimal; at and chained_at are UTC
--     'YYYY-MM-DDTHH:MM:SS.ffffffZ' (microseconds); details is PostgreSQL's jsonb text output (details::text).
--
-- Existing rows (written before this migration) are append-only and are NOT updated. Instead they are chained here,
-- once, in (org_id, seq) order, into audit_chain_legacy (chain_index 1…n per organisation, chained_at NULL in the
-- canonical bytes); the first new event continues from the last legacy hash. So every event, old or new, is in one
-- chain per organisation and an edit to any of them is detected (audit_chain_verify, verifyAuditChain).
--
-- An event deleted ON PURPOSE (7-year retention, a merchant's erasure that removes rows mentioning them from other
-- organisations) leaves its links in audit_chain_erasures (index, prev_hash, hash: no content), recorded by the code
-- that deletes it, so the chain stays verifiable without the content. Any other gap is reported as a break.

LOCK TABLE audit_events IN EXCLUSIVE MODE;
--> statement-breakpoint
ALTER TABLE audit_events ADD COLUMN chain_index bigint;
--> statement-breakpoint
ALTER TABLE audit_events ADD COLUMN prev_hash text;
--> statement-breakpoint
ALTER TABLE audit_events ADD COLUMN hash text;
--> statement-breakpoint
ALTER TABLE audit_events ADD COLUMN hash_alg text;
--> statement-breakpoint
ALTER TABLE audit_events ADD COLUMN chained_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE audit_events ADD CONSTRAINT audit_events_hash_chk CHECK ((hash IS NULL OR hash ~ '^[0-9a-f]{64}$') AND (prev_hash IS NULL OR prev_hash ~ '^[0-9a-f]{64}$'));
--> statement-breakpoint
CREATE UNIQUE INDEX audit_events_chain_uq ON audit_events (org_id, chain_index) WHERE chain_index IS NOT NULL;
--> statement-breakpoint

-- crypto-agility (part 7): every stored hash names its algorithm. Existing hashes are SHA-256 (hex).
ALTER TABLE uploads ADD COLUMN content_sha256_alg text DEFAULT 'sha256-v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE upload_blobs ADD COLUMN sha256_alg text DEFAULT 'sha256-v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE approval_requests ADD COLUMN payload_sha256_alg text DEFAULT 'sha256-v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE approval_decisions ADD COLUMN payload_sha256_alg text DEFAULT 'sha256-v1' NOT NULL;
--> statement-breakpoint

CREATE FUNCTION audit_chain_field(x text) RETURNS bytea LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT CASE WHEN x IS NULL THEN '\x00'::bytea ELSE '\x01'::bytea || int4send(octet_length(convert_to(x, 'UTF8'))) || convert_to(x, 'UTF8') END $$;
--> statement-breakpoint
CREATE FUNCTION audit_chain_ts(x timestamptz) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT to_char(x AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') $$;
--> statement-breakpoint
CREATE FUNCTION audit_chain_canonical(p_org uuid, p_index bigint, p_seq bigint, p_engine_id text, p_source text, p_actor text, p_action text,
  p_entity_type text, p_entity_id text, p_summary text, p_at timestamptz, p_chained_at timestamptz, p_details jsonb) RETURNS bytea
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT convert_to('clearline-audit-event-v1', 'UTF8')
    || public.audit_chain_field(p_org::text) || public.audit_chain_field(p_index::text) || public.audit_chain_field(p_seq::text)
    || public.audit_chain_field(p_engine_id) || public.audit_chain_field(p_source) || public.audit_chain_field(p_actor)
    || public.audit_chain_field(p_action) || public.audit_chain_field(p_entity_type) || public.audit_chain_field(p_entity_id)
    || public.audit_chain_field(p_summary) || public.audit_chain_field(public.audit_chain_ts(p_at))
    || public.audit_chain_field(public.audit_chain_ts(p_chained_at)) || public.audit_chain_field(p_details::text)
$$;
--> statement-breakpoint

-- The existing rows' chain (computed once, below). Hashes only.
CREATE TABLE "audit_chain_legacy" (
	"org_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"seq" bigint NOT NULL,
	"chain_index" bigint NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"hash_alg" text DEFAULT 'audit-chain-sha256-v1' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("org_id", "chain_index"),
	CONSTRAINT "audit_chain_legacy_seq_uq" UNIQUE ("org_id", "seq"),
	CONSTRAINT "audit_chain_legacy_hash_chk" CHECK ("hash" ~ '^[0-9a-f]{64}$' AND "prev_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
-- Links kept for events deleted on purpose (retention, erasure). Hashes only, never content.
CREATE TABLE "audit_chain_erasures" (
	"org_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"chain_index" bigint NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"hash_alg" text DEFAULT 'audit-chain-sha256-v1' NOT NULL,
	"reason" text NOT NULL,
	"erased_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("org_id", "chain_index"),
	CONSTRAINT "audit_chain_erasures_reason_chk" CHECK ("reason" IN ('retention', 'merchant_erasure')),
	CONSTRAINT "audit_chain_erasures_hash_chk" CHECK ("hash" ~ '^[0-9a-f]{64}$' AND "prev_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TRIGGER audit_chain_legacy_append_only BEFORE UPDATE OR DELETE ON audit_chain_legacy FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER audit_chain_erasures_append_only BEFORE UPDATE OR DELETE ON audit_chain_erasures FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint

DO $$
DECLARE r record; cur uuid := NULL; prev bytea; idx bigint := 0; h bytea;
BEGIN
  FOR r IN SELECT * FROM public.audit_events ORDER BY org_id, seq LOOP
    IF cur IS DISTINCT FROM r.org_id THEN cur := r.org_id; prev := decode(repeat('00', 32), 'hex'); idx := 0; END IF;
    idx := idx + 1;
    h := sha256(prev || public.audit_chain_canonical(r.org_id, idx, r.seq, r.engine_id, r.source, r.actor_user_id, r.action, r.entity_type,
      r.entity_id, r.summary, r.at, NULL, r.details));
    INSERT INTO public.audit_chain_legacy (org_id, seq, chain_index, prev_hash, hash) VALUES (r.org_id, r.seq, idx, encode(prev, 'hex'), encode(h, 'hex'));
    prev := h;
  END LOOP;
END $$;
--> statement-breakpoint

-- The chain head of an organisation: the highest index among chained events, legacy entries and erasures.
CREATE FUNCTION audit_chain_head(p_org uuid) RETURNS TABLE (chain_index bigint, hash text) LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.chain_index, x.hash FROM (
    (SELECT e.chain_index, e.hash FROM public.audit_events e WHERE e.org_id = p_org AND e.chain_index IS NOT NULL ORDER BY e.chain_index DESC LIMIT 1)
    UNION ALL (SELECT l.chain_index, l.hash FROM public.audit_chain_legacy l WHERE l.org_id = p_org ORDER BY l.chain_index DESC LIMIT 1)
    UNION ALL (SELECT x.chain_index, x.hash FROM public.audit_chain_erasures x WHERE x.org_id = p_org ORDER BY x.chain_index DESC LIMIT 1)
  ) x ORDER BY x.chain_index DESC LIMIT 1
$$;
--> statement-breakpoint
CREATE FUNCTION audit_chain_link() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE head record; prev text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clearline-audit-chain:' || NEW.org_id::text, 0));
  SELECT * INTO head FROM public.audit_chain_head(NEW.org_id);
  prev := coalesce(head.hash, repeat('0', 64));
  NEW.chain_index := coalesce(head.chain_index, 0) + 1;
  NEW.prev_hash := prev;
  NEW.chained_at := clock_timestamp();
  NEW.hash_alg := 'audit-chain-sha256-v1';
  NEW.hash := encode(sha256(decode(prev, 'hex') || public.audit_chain_canonical(NEW.org_id, NEW.chain_index, NEW.seq, NEW.engine_id, NEW.source,
    NEW.actor_user_id, NEW.action, NEW.entity_type, NEW.entity_id, NEW.summary, NEW.at, NEW.chained_at, NEW.details)), 'hex');
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_events_chain BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_chain_link();
--> statement-breakpoint

-- Verification inside the database (the app's Evidence page; tests compare it with the TypeScript verifier). Allowed for
-- an active member of the organisation in context, the jobs login and the owner. Returns counts and the first break.
CREATE FUNCTION audit_chain_verify(p_org uuid) RETURNS TABLE (entries bigint, with_content bigint, erased bigint, unchained bigint,
  first_break bigint, reason text, head_hash text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; last_idx bigint := 0; last_hash text := repeat('0', 64); n bigint := 0; c bigint := 0; er bigint := 0; brk bigint; why text; calc text;
BEGIN
  IF NOT ((p_org = public.app_org_id() AND public.app_is_member(p_org)) OR pg_has_role(session_user, 'clearline_jobs', 'MEMBER')
          OR pg_has_role(session_user, 'clearline_owner', 'MEMBER')) THEN
    RAISE EXCEPTION 'audit_chain_verify: not allowed for this organisation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR r IN
    SELECT * FROM (
      SELECT e.chain_index AS idx, 0 AS pri, e.prev_hash AS prev, e.hash AS h, true AS has_content, e.org_id, e.seq, e.engine_id, e.source, e.actor_user_id,
        e.action, e.entity_type, e.entity_id, e.summary, e.at, e.chained_at, e.details
      FROM public.audit_events e WHERE e.org_id = p_org AND e.chain_index IS NOT NULL
      UNION ALL
      SELECT l.chain_index, CASE WHEN e.seq IS NULL THEN 1 ELSE 0 END, l.prev_hash, l.hash, e.seq IS NOT NULL, l.org_id, l.seq, e.engine_id, e.source, e.actor_user_id,
        e.action, e.entity_type, e.entity_id, e.summary, e.at, NULL::timestamptz, e.details
      FROM public.audit_chain_legacy l LEFT JOIN public.audit_events e ON e.org_id = l.org_id AND e.seq = l.seq WHERE l.org_id = p_org
      UNION ALL
      SELECT x.chain_index, 2, x.prev_hash, x.hash, false, x.org_id, NULL::bigint, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL::timestamptz, NULL::timestamptz, NULL::jsonb
      FROM public.audit_chain_erasures x WHERE x.org_id = p_org
    ) q ORDER BY idx, pri
  LOOP
    IF r.idx = last_idx AND last_idx > 0 THEN
      IF r.h <> last_hash AND brk IS NULL THEN brk := r.idx; why := 'two different entries for one index'; END IF;
      CONTINUE;
    END IF;
    n := n + 1;
    IF brk IS NULL AND r.idx <> last_idx + 1 THEN brk := last_idx + 1; why := 'missing entry'; END IF;
    IF brk IS NULL AND r.prev <> last_hash THEN brk := r.idx; why := 'link to the previous entry does not match'; END IF;
    IF r.has_content THEN
      c := c + 1;
      calc := encode(sha256(decode(r.prev, 'hex') || public.audit_chain_canonical(r.org_id, r.idx, r.seq, r.engine_id, r.source, r.actor_user_id,
        r.action, r.entity_type, r.entity_id, r.summary, r.at, r.chained_at, r.details)), 'hex');
      IF brk IS NULL AND calc <> r.h THEN brk := r.idx; why := 'event content does not match its hash'; END IF;
    ELSE
      er := er + 1;
    END IF;
    last_idx := r.idx; last_hash := r.h;
  END LOOP;
  entries := n; with_content := c; erased := er;
  SELECT count(*) INTO unchained FROM public.audit_events e WHERE e.org_id = p_org AND e.chain_index IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.audit_chain_legacy l WHERE l.org_id = e.org_id AND l.seq = e.seq);
  IF brk IS NULL AND unchained > 0 THEN brk := last_idx + 1; why := 'event(s) inserted without a chain link'; END IF;
  first_break := brk; reason := why; head_hash := CASE WHEN n = 0 THEN NULL ELSE last_hash END;
  RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION audit_chain_field(text), audit_chain_ts(timestamptz),
  audit_chain_canonical(uuid, bigint, bigint, text, text, text, text, text, text, text, timestamptz, timestamptz, jsonb),
  audit_chain_head(uuid), audit_chain_link(), audit_chain_verify(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit_chain_verify(uuid) TO clearline_app, clearline_jobs;
--> statement-breakpoint

-- Isolation, as every organisation table (0087): only inside the transaction's organisation, only to an active member;
-- hidden from an Auditor, who cannot write. Read-only for the app: only the migration (legacy) and the owner
-- connection's retention and erasure code (erasures) write them.
ALTER TABLE audit_chain_legacy ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_chain_legacy FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_chain_erasures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_chain_erasures FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON audit_chain_legacy, audit_chain_erasures FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON audit_chain_legacy TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY auditor_read ON audit_chain_legacy AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON audit_chain_legacy AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON audit_chain_legacy AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON audit_chain_legacy AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY merchant_isolation ON audit_chain_erasures TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY auditor_read ON audit_chain_erasures AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON audit_chain_erasures AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON audit_chain_erasures AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON audit_chain_erasures AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT ON audit_chain_legacy, audit_chain_erasures TO clearline_app;
