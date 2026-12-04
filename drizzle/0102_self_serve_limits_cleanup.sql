-- v1/self-serve part B: LIMITS, SUSPENSION, INACTIVITY CLEAN-UP and the OPERATOR'S VIEW of self-serve organisations
-- (an organisation is self-serve iff it has a self_serve_orgs row, drizzle/0100). Runs as the schema owner. ADDITIVE
-- ONLY: two new tables, new functions and triggers, new grants; no existing table, column, function, policy or grant
-- changes. Every check below returns at once for an organisation WITHOUT a self_serve_orgs row (invited, created by the
-- platform console, sample companies), so nothing changes for them; with no self_serve_orgs row at all (self sign-up
-- off) the database behaves exactly as before.
--
--  * Limits (self_serve_orgs.max_upload_bytes / max_payment_rows / max_members), enforced by triggers whoever writes:
--      - uploads: the bytes of every upload not deleted (uploads.byte_size) plus every trade document
--        (trade_documents.byte_size) may not exceed max_upload_bytes (BEFORE INSERT on uploads and trade_documents);
--      - payment rows: the rows the organisation brings in that describe a payment, an order or a settlement, whichever
--        path wrote them (file normalisation, provider API pull, scheduled pickup, ledger connection): invoices,
--        provider_payment_records, settlement_batch_lines, settlement_payment_lines, bank_lines and ledger_invoices,
--        together at most max_payment_rows (AFTER INSERT, once per statement, with the inserted rows);
--      - members: active memberships plus pending, unexpired invitations at most max_members (BEFORE INSERT on
--        org_invitations: members + other pending invitations + this one; BEFORE INSERT or re-activation on
--        organization_memberships: other active members + pending invitations for other addresses + this one).
--    Each takes a per-organisation advisory lock before counting, so two concurrent writes cannot both pass. The refusal
--    is 'workspace limit: <uploads|payment_rows|members> <limit>' (check_violation); the app turns it into a plain
--    message (src/lib/clearline/self-serve/limits.ts).
--  * Suspended or deleted: a statement trigger on every table with an org_id column (except audit_events and the
--    self-serve bookkeeping tables) refuses INSERT, UPDATE and DELETE while the transaction's organisation
--    (app.org_id: the runtime and provisioning logins set it for every request inside an organisation) is a suspended
--    or deleted self-serve organisation: 'workspace suspended' / 'workspace deleted'. Reads are unaffected, so members of
--    a suspended organisation can still sign in and read (and download) their data. A deleted organisation's
--    memberships are ended, so nobody reaches it at all; new memberships and invitations to it are refused.
--  * self_serve_activity_days: one row per self-serve organisation and UTC day on which any member used it (written
--    by self_serve_touch). The operator's "active workspaces per day" counts them. The organisation's own data: erased
--    with it.
--  * self_serve_erasures: when an organisation marked deleted (inactivity, or a platform operator) had its data erased
--    by the owner's clean-up job: the receipt id (merchant_deletions.id) and the counts. Survives the erasure.
--  * self_serve_touch() (runtime): the selected organisation's last activity, at most once an hour, and today's
--    activity row; activity clears the inactivity warning. self_serve_my_workspace() (runtime): the organisation's own
--    limits, usage and status for Settings and the workspace banners (any active member; totals only).
--  * self_serve_org_paused(org) (jobs): whether the scheduler should skip an organisation (suspended or deleted).
--  * prov_selfserve_* (SECURITY DEFINER, clearline_provisioning only, each re-checks the platform operator and audits
--    in the organisation's log): list with usage, set limits, suspend / unsuspend, mark deleted (the typed name must
--    match), daily counts.

CREATE TABLE self_serve_activity_days (
  org_id uuid NOT NULL REFERENCES organizations(id),
  day date NOT NULL,
  PRIMARY KEY (org_id, day)
);
--> statement-breakpoint
CREATE INDEX self_serve_activity_days_day_idx ON self_serve_activity_days (day);
--> statement-breakpoint
ALTER TABLE self_serve_activity_days ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE self_serve_activity_days FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON self_serve_activity_days FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE self_serve_erasures (
  org_id uuid PRIMARY KEY REFERENCES organizations(id),
  deletion_id uuid NOT NULL,
  erased_at timestamp with time zone NOT NULL,
  counts jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE self_serve_erasures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE self_serve_erasures FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON self_serve_erasures FROM PUBLIC;
--> statement-breakpoint
-- the Auditor policies every organisation table carries (drizzle/0078). Neither table is granted to the runtime at all;
-- these only keep the rule "every organisation table carries them" true (tests/control/auditor.test.ts)
CREATE POLICY auditor_read ON self_serve_activity_days AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON self_serve_activity_days AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON self_serve_activity_days AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON self_serve_activity_days AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_read ON self_serve_erasures AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON self_serve_erasures AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON self_serve_erasures AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON self_serve_erasures AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Usage (internal: the owner and the functions below only)
-- ---------------------------------------------------------------------------------------------------------------

CREATE FUNCTION self_serve_usage_of(p_org uuid) RETURNS TABLE (upload_bytes bigint, payment_rows bigint, members integer, pending_invitations integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT
    (SELECT coalesce(sum(u.byte_size), 0) FROM public.uploads u WHERE u.org_id = p_org AND u.status <> 'deleted')
      + (SELECT coalesce(sum(d.byte_size), 0) FROM public.trade_documents d WHERE d.org_id = p_org),
    (SELECT count(*) FROM public.invoices WHERE org_id = p_org) + (SELECT count(*) FROM public.provider_payment_records WHERE org_id = p_org)
      + (SELECT count(*) FROM public.settlement_batch_lines WHERE org_id = p_org) + (SELECT count(*) FROM public.settlement_payment_lines WHERE org_id = p_org)
      + (SELECT count(*) FROM public.bank_lines WHERE org_id = p_org) + (SELECT count(*) FROM public.ledger_invoices WHERE org_id = p_org),
    (SELECT count(*)::int FROM public.organization_memberships m WHERE m.org_id = p_org AND m.revoked_at IS NULL),
    (SELECT count(*)::int FROM public.org_invitations i WHERE i.org_id = p_org AND i.status = 'pending' AND i.expires_at > now())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION self_serve_usage_of(uuid) FROM PUBLIC;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Limits (triggers; nobody calls these functions directly)
-- ---------------------------------------------------------------------------------------------------------------

CREATE FUNCTION self_serve_upload_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim bigint; used bigint;
BEGIN
  SELECT max_upload_bytes INTO lim FROM public.self_serve_orgs WHERE org_id = NEW.org_id;
  IF lim IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clearline|self-serve-usage|' || NEW.org_id::text));
  SELECT upload_bytes INTO used FROM public.self_serve_usage_of(NEW.org_id);
  IF used + NEW.byte_size > lim THEN
    RAISE EXCEPTION 'workspace limit: uploads %', lim USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER uploads_self_serve_limit BEFORE INSERT ON uploads FOR EACH ROW EXECUTE FUNCTION self_serve_upload_limit();
--> statement-breakpoint
CREATE TRIGGER trade_documents_self_serve_limit BEFORE INSERT ON trade_documents FOR EACH ROW EXECUTE FUNCTION self_serve_upload_limit();
--> statement-breakpoint
CREATE FUNCTION self_serve_payment_rows_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; used bigint;
BEGIN
  FOR r IN SELECT s.org_id, s.max_payment_rows FROM public.self_serve_orgs s WHERE s.org_id IN (SELECT DISTINCT n.org_id FROM new_rows n) ORDER BY s.org_id LOOP
    PERFORM pg_advisory_xact_lock(hashtext('clearline|self-serve-usage|' || r.org_id::text));
    SELECT payment_rows INTO used FROM public.self_serve_usage_of(r.org_id);
    IF used > r.max_payment_rows THEN
      RAISE EXCEPTION 'workspace limit: payment_rows %', r.max_payment_rows USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_self_serve_limit AFTER INSERT ON invoices REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION self_serve_payment_rows_limit();
--> statement-breakpoint
CREATE TRIGGER provider_payment_records_self_serve_limit AFTER INSERT ON provider_payment_records REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION self_serve_payment_rows_limit();
--> statement-breakpoint
CREATE TRIGGER settlement_batch_lines_self_serve_limit AFTER INSERT ON settlement_batch_lines REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION self_serve_payment_rows_limit();
--> statement-breakpoint
CREATE TRIGGER settlement_payment_lines_self_serve_limit AFTER INSERT ON settlement_payment_lines REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION self_serve_payment_rows_limit();
--> statement-breakpoint
CREATE TRIGGER bank_lines_self_serve_limit AFTER INSERT ON bank_lines REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION self_serve_payment_rows_limit();
--> statement-breakpoint
CREATE TRIGGER ledger_invoices_self_serve_limit AFTER INSERT ON ledger_invoices REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION self_serve_payment_rows_limit();
--> statement-breakpoint
-- A new or re-activated membership: the other active members, plus pending unexpired invitations for other addresses (an
-- accepted invitation is its own person), plus this one. (A suspended or deleted organisation takes none.)
CREATE FUNCTION self_serve_member_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.self_serve_orgs%ROWTYPE; n int;
BEGIN
  IF NEW.revoked_at IS NOT NULL OR (TG_OP = 'UPDATE' AND OLD.revoked_at IS NULL) THEN RETURN NEW; END IF;
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = NEW.org_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF s.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'workspace deleted' USING ERRCODE = 'check_violation'; END IF;
  IF s.suspended_at IS NOT NULL THEN RAISE EXCEPTION 'workspace suspended' USING ERRCODE = 'check_violation'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clearline|self-serve-usage|' || NEW.org_id::text));
  SELECT (SELECT count(*) FROM public.organization_memberships m WHERE m.org_id = NEW.org_id AND m.revoked_at IS NULL AND m.user_id <> NEW.user_id)
       + (SELECT count(*) FROM public.org_invitations i WHERE i.org_id = NEW.org_id AND i.status = 'pending' AND i.expires_at > now()
            AND lower(i.email) <> (SELECT lower(x.email) FROM public.users x WHERE x.id = NEW.user_id))
    INTO n;
  IF n + 1 > s.max_members THEN
    RAISE EXCEPTION 'workspace limit: members %', s.max_members USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER organization_memberships_self_serve_limit BEFORE INSERT OR UPDATE OF revoked_at ON organization_memberships FOR EACH ROW EXECUTE FUNCTION self_serve_member_limit();
--> statement-breakpoint
-- A new invitation: active members (other than the invited person) plus other pending, unexpired invitations plus this one.
CREATE FUNCTION self_serve_invitation_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.self_serve_orgs%ROWTYPE; n int;
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = NEW.org_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF s.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'workspace deleted' USING ERRCODE = 'check_violation'; END IF;
  IF s.suspended_at IS NOT NULL THEN RAISE EXCEPTION 'workspace suspended' USING ERRCODE = 'check_violation'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clearline|self-serve-usage|' || NEW.org_id::text));
  SELECT (SELECT count(*) FROM public.organization_memberships m JOIN public.users x ON x.id = m.user_id
           WHERE m.org_id = NEW.org_id AND m.revoked_at IS NULL AND lower(x.email) <> lower(NEW.email))
       + (SELECT count(*) FROM public.org_invitations i WHERE i.org_id = NEW.org_id AND i.status = 'pending' AND i.expires_at > now() AND lower(i.email) <> lower(NEW.email))
    INTO n;
  IF n + 1 > s.max_members THEN
    RAISE EXCEPTION 'workspace limit: members %', s.max_members USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER org_invitations_self_serve_limit BEFORE INSERT ON org_invitations FOR EACH ROW EXECUTE FUNCTION self_serve_invitation_limit();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Suspended or deleted: no writes inside the organisation
-- ---------------------------------------------------------------------------------------------------------------

CREATE FUNCTION self_serve_writable() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.app_org_id(); s public.self_serve_orgs%ROWTYPE;
BEGIN
  IF o IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = o;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF s.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'workspace deleted' USING ERRCODE = 'check_violation'; END IF;
  IF s.suspended_at IS NOT NULL THEN RAISE EXCEPTION 'workspace suspended' USING ERRCODE = 'check_violation'; END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- every table with an org_id column (partitioned parents included, partitions through their parent), except the audit
-- log (an export or a refusal is still recorded) and the self-serve bookkeeping tables
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.table_name AS t FROM information_schema.columns c JOIN pg_class k ON k.oid = format('public.%I', c.table_name)::regclass
    WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND k.relkind IN ('r', 'p') AND NOT k.relispartition
      AND c.table_name NOT IN ('audit_events', 'self_serve_orgs', 'self_serve_activity_days', 'self_serve_erasures')
    ORDER BY 1
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.self_serve_writable()',
      left(r.t, 40) || '_self_serve_writable', r.t);
  END LOOP;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION self_serve_upload_limit(), self_serve_payment_rows_limit(), self_serve_member_limit(), self_serve_invitation_limit(), self_serve_writable() FROM PUBLIC;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Runtime: activity, and the organisation's own limits, usage and status
-- ---------------------------------------------------------------------------------------------------------------

-- The transaction's organisation was used by the signed-in member: its last activity (at most once an hour, or at once
-- when a warning is out or the day changed) and today's activity row. Returns whether it wrote, and the inactivity
-- warning it cleared (null when none). Not for an organisation that is deleted. Any other organisation: nothing.
CREATE FUNCTION self_serve_touch() RETURNS TABLE (touched boolean, cleared_warning_at timestamptz, cleared_last_active_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.app_org_id(); s public.self_serve_orgs%ROWTYPE;
BEGIN
  IF o IS NULL OR NOT public.app_is_member(o) THEN RETURN QUERY SELECT false, NULL::timestamptz, NULL::timestamptz; RETURN; END IF;
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = o FOR UPDATE;
  IF NOT FOUND OR s.deleted_at IS NOT NULL THEN RETURN QUERY SELECT false, NULL::timestamptz, NULL::timestamptz; RETURN; END IF;
  IF s.inactivity_warned_at IS NULL AND s.last_active_at > now() - interval '1 hour' AND (s.last_active_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
     AND EXISTS (SELECT 1 FROM public.self_serve_activity_days a WHERE a.org_id = o AND a.day = (now() AT TIME ZONE 'UTC')::date) THEN
    RETURN QUERY SELECT false, NULL::timestamptz, NULL::timestamptz; RETURN;
  END IF;
  UPDATE public.self_serve_orgs SET last_active_at = greatest(last_active_at, now()), inactivity_warned_at = NULL WHERE org_id = o;
  INSERT INTO public.self_serve_activity_days (org_id, day) VALUES (o, (now() AT TIME ZONE 'UTC')::date) ON CONFLICT DO NOTHING;
  IF s.inactivity_warned_at IS NOT NULL THEN
    INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
    VALUES (o, 'server', public.app_user_id(), 'self_serve_inactivity_cleared', 'organization', o::text,
      'Inactivity warning cleared: a member used the workspace', now(), jsonb_build_object('warnedAt', s.inactivity_warned_at, 'lastActiveAt', s.last_active_at));
  END IF;
  RETURN QUERY SELECT true, s.inactivity_warned_at, s.last_active_at;
END $$;
--> statement-breakpoint
-- The organisation's own row, limits and usage (totals only, whatever the member's entity scope); any active member.
CREATE FUNCTION self_serve_my_workspace() RETURNS TABLE (max_upload_bytes bigint, max_payment_rows integer, max_members integer,
  upload_bytes bigint, payment_rows bigint, members integer, pending_invitations integer,
  last_active_at timestamptz, inactivity_warned_at timestamptz, suspended_at timestamptz, deleted_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE o uuid := public.app_org_id();
BEGIN
  IF o IS NULL OR NOT public.app_is_member(o) THEN RETURN; END IF;
  RETURN QUERY SELECT s.max_upload_bytes, s.max_payment_rows, s.max_members, u.upload_bytes, u.payment_rows, u.members, u.pending_invitations,
    s.last_active_at, s.inactivity_warned_at, s.suspended_at, s.deleted_at
  FROM public.self_serve_orgs s CROSS JOIN LATERAL public.self_serve_usage_of(s.org_id) u WHERE s.org_id = o;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION self_serve_touch(), self_serve_my_workspace() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION self_serve_touch(), self_serve_my_workspace() TO clearline_app;
--> statement-breakpoint
-- The scheduler skips a suspended or deleted self-serve organisation (one boolean about an id the caller already holds).
CREATE FUNCTION self_serve_org_paused(p_org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.self_serve_orgs WHERE org_id = p_org AND (suspended_at IS NOT NULL OR deleted_at IS NOT NULL))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION self_serve_org_paused(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION self_serve_org_paused(uuid) TO clearline_jobs;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Platform console: the Sign-ups section (platform operators only; each audited in the organisation's log)
-- ---------------------------------------------------------------------------------------------------------------

CREATE FUNCTION prov_selfserve_audit(o uuid, act text, summary text, details jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
  VALUES (o, 'server', public.app_user_id(), act, 'organization', o::text, summary || ' (platform console)', now(), details)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_selfserve_audit(uuid, text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
-- Every self-serve organisation (deleted ones too) with its owner's email, limits, usage and status. No organisation's data.
CREATE FUNCTION prov_selfserve_orgs() RETURNS TABLE (org_id uuid, name text, slug text, owner_email text, country text, base_currency text,
  created_at timestamptz, last_active_at timestamptz, inactivity_warned_at timestamptz, suspended_at timestamptz, deleted_at timestamptz,
  deleted_reason text, erased_at timestamptz, max_upload_bytes bigint, max_payment_rows integer, max_members integer,
  upload_bytes bigint, payment_rows bigint, members integer, pending_invitations integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_platform_operator();
  RETURN QUERY SELECT s.org_id, o.name, o.slug, CASE WHEN e.org_id IS NULL THEN u.email END, s.country, s.base_currency,
    s.created_at, s.last_active_at, s.inactivity_warned_at, s.suspended_at, s.deleted_at, s.deleted_reason, e.erased_at,
    s.max_upload_bytes, s.max_payment_rows, s.max_members, x.upload_bytes, x.payment_rows, x.members, x.pending_invitations
  FROM public.self_serve_orgs s JOIN public.organizations o ON o.id = s.org_id JOIN public.users u ON u.id = s.owner_user_id
  LEFT JOIN public.self_serve_erasures e ON e.org_id = s.org_id CROSS JOIN LATERAL public.self_serve_usage_of(s.org_id) x
  ORDER BY s.created_at DESC, s.org_id LIMIT 1000;
END $$;
--> statement-breakpoint
-- New limits for one organisation: each at least the default (50 MB, 20,000 rows, 5 members) and at most a ceiling.
CREATE FUNCTION prov_selfserve_set_limits(p_org uuid, p_max_upload_bytes bigint, p_max_payment_rows integer, p_max_members integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE op text := public.prov_require_platform_operator(); s public.self_serve_orgs%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a self-serve organisation'); END IF;
  IF s.deleted_at IS NOT NULL THEN PERFORM public.prov_invalid('this organisation was deleted'); END IF;
  IF p_max_upload_bytes IS NULL OR p_max_upload_bytes NOT BETWEEN 52428800 AND 107374182400 THEN PERFORM public.prov_invalid('uploads are 50 MB to 100 GB'); END IF;
  IF p_max_payment_rows IS NULL OR p_max_payment_rows NOT BETWEEN 20000 AND 100000000 THEN PERFORM public.prov_invalid('payment rows are 20,000 to 100,000,000'); END IF;
  IF p_max_members IS NULL OR p_max_members NOT BETWEEN 5 AND 10000 THEN PERFORM public.prov_invalid('members are 5 to 10,000'); END IF;
  UPDATE public.self_serve_orgs SET max_upload_bytes = p_max_upload_bytes, max_payment_rows = p_max_payment_rows, max_members = p_max_members,
    limits_raised_by = op, limits_raised_at = now() WHERE org_id = p_org;
  PERFORM public.prov_selfserve_audit(p_org, 'self_serve_limits_changed',
    format('Workspace limits set to %s bytes of uploads, %s payment rows and %s members (were %s, %s and %s)',
      p_max_upload_bytes, p_max_payment_rows, p_max_members, s.max_upload_bytes, s.max_payment_rows, s.max_members),
    jsonb_build_object('maxUploadBytes', p_max_upload_bytes, 'maxPaymentRows', p_max_payment_rows, 'maxMembers', p_max_members,
      'previous', jsonb_build_object('maxUploadBytes', s.max_upload_bytes, 'maxPaymentRows', s.max_payment_rows, 'maxMembers', s.max_members), 'operatorUserId', op));
END $$;
--> statement-breakpoint
-- Suspend (no writes; members still sign in and read) or unsuspend (the inactivity clock restarts from now).
CREATE FUNCTION prov_selfserve_set_suspended(p_org uuid, p_suspended boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE op text := public.prov_require_platform_operator(); s public.self_serve_orgs%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a self-serve organisation'); END IF;
  IF s.deleted_at IS NOT NULL THEN PERFORM public.prov_invalid('this organisation was deleted'); END IF;
  IF p_suspended IS NULL THEN PERFORM public.prov_invalid('suspend or unsuspend'); END IF;
  IF p_suspended THEN
    IF s.suspended_at IS NOT NULL THEN PERFORM public.prov_invalid('this organisation is already suspended'); END IF;
    UPDATE public.self_serve_orgs SET suspended_at = now(), suspended_by = op WHERE org_id = p_org;
    PERFORM public.prov_selfserve_audit(p_org, 'self_serve_suspended', 'Workspace suspended: members can sign in and read, nothing can be changed',
      jsonb_build_object('operatorUserId', op));
  ELSE
    IF s.suspended_at IS NULL THEN PERFORM public.prov_invalid('this organisation is not suspended'); END IF;
    UPDATE public.self_serve_orgs SET suspended_at = NULL, suspended_by = NULL, inactivity_warned_at = NULL, last_active_at = greatest(last_active_at, now()) WHERE org_id = p_org;
    PERFORM public.prov_selfserve_audit(p_org, 'self_serve_unsuspended', 'Workspace unsuspended (the inactivity clock restarts today)',
      jsonb_build_object('operatorUserId', op, 'suspendedAt', s.suspended_at, 'suspendedBy', s.suspended_by));
  END IF;
END $$;
--> statement-breakpoint
-- Delete: the typed name must match. The organisation can never be used again from this moment (its memberships end,
-- pending invitations are revoked, every write is refused); the owner's clean-up job erases its data on its next run.
CREATE FUNCTION prov_selfserve_delete(p_org uuid, p_confirm_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE op text := public.prov_require_platform_operator(); s public.self_serve_orgs%ROWTYPE; nm text; m int; i int;
BEGIN
  SELECT * INTO s FROM public.self_serve_orgs WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.prov_invalid('not a self-serve organisation'); END IF;
  IF s.deleted_at IS NOT NULL THEN PERFORM public.prov_invalid('this organisation was already deleted'); END IF;
  SELECT name INTO nm FROM public.organizations WHERE id = p_org;
  IF p_confirm_name IS NULL OR btrim(p_confirm_name) <> nm THEN PERFORM public.prov_invalid('type the organisation''s name exactly to delete it'); END IF;
  UPDATE public.self_serve_orgs SET deleted_at = now(), deleted_by = op, deleted_reason = 'operator' WHERE org_id = p_org;
  UPDATE public.organization_memberships SET revoked_at = now() WHERE org_id = p_org AND revoked_at IS NULL;
  GET DIAGNOSTICS m = ROW_COUNT;
  UPDATE public.org_invitations SET status = 'revoked', closed_at = now() WHERE org_id = p_org AND status = 'pending';
  GET DIAGNOSTICS i = ROW_COUNT;
  PERFORM public.prov_selfserve_audit(p_org, 'self_serve_deleted',
    format('Workspace deleted by a platform operator: %s membership(s) ended, %s invitation(s) revoked; its data is erased by the next clean-up run', m, i),
    jsonb_build_object('reason', 'operator', 'operatorUserId', op, 'membershipsEnded', m, 'invitationsRevoked', i));
END $$;
--> statement-breakpoint
-- Sign-ups and active workspaces per UTC day, the last p_days days up to today (counts only).
CREATE FUNCTION prov_selfserve_daily(p_days integer) RETURNS TABLE (day date, signups integer, active integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  PERFORM public.prov_require_platform_operator();
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 366 THEN PERFORM public.prov_invalid('1–366 days'); END IF;
  RETURN QUERY SELECT d::date,
    (SELECT count(*)::int FROM public.self_serve_orgs s WHERE (s.created_at AT TIME ZONE 'UTC')::date = d::date),
    (SELECT count(*)::int FROM public.self_serve_activity_days a WHERE a.day = d::date)
  FROM generate_series(today - (p_days - 1), today, interval '1 day') d ORDER BY 1 DESC;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION prov_selfserve_orgs(), prov_selfserve_set_limits(uuid, bigint, integer, integer), prov_selfserve_set_suspended(uuid, boolean),
  prov_selfserve_delete(uuid, text), prov_selfserve_daily(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prov_selfserve_orgs(), prov_selfserve_set_limits(uuid, bigint, integer, integer), prov_selfserve_set_suspended(uuid, boolean),
  prov_selfserve_delete(uuid, text), prov_selfserve_daily(integer) TO clearline_provisioning;
