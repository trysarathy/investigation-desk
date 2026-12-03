-- v1/email-access (Parts B + C together): invitations and a reset sample company. Additive only.
--
-- A reset retires the old sample company (drizzle/0098) and moves its real members to the new one. From then on:
--   - the platform console's "Invite a person" list leaves retired sample companies out (prov_platform_invite_targets,
--     first created in 0097 and not yet deployed anywhere, is replaced with the same signature);
--   - no new invitation to a retired sample company can be written, by any path (a trigger on org_invitations);
--   - invitations still pending for it are revoked when it is retired (audited in the old company), so nobody can join a
--     retired company through an old link. The operator invites them again to the current sample company.
CREATE OR REPLACE FUNCTION prov_platform_invite_targets() RETURNS TABLE (id uuid, slug text, name text, kind text, data_mode text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_platform_operator();
  RETURN QUERY SELECT o.id, o.slug, o.name, o.kind, o.data_mode FROM public.organizations o
  WHERE o.data_mode IN ('live', 'sample_company')
    AND NOT EXISTS (SELECT 1 FROM public.sample_companies s WHERE s.org_id = o.id AND s.retired_at IS NOT NULL)
  ORDER BY (o.data_mode = 'sample_company') DESC, o.name, o.slug LIMIT 500;
END $$;
--> statement-breakpoint
CREATE FUNCTION refuse_invitation_to_retired_sample() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sample_companies s WHERE s.org_id = NEW.org_id AND s.retired_at IS NOT NULL) THEN
    RAISE EXCEPTION 'provisioning: this sample company was reset; invite the person to the current sample company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION refuse_invitation_to_retired_sample() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER org_invitations_not_to_retired_sample BEFORE INSERT ON org_invitations FOR EACH ROW EXECUTE FUNCTION refuse_invitation_to_retired_sample();
--> statement-breakpoint
CREATE FUNCTION sample_company_retired_close_invitations() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i uuid;
BEGIN
  IF OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL THEN
    FOR i IN UPDATE public.org_invitations SET status = 'revoked', closed_at = now() WHERE org_id = NEW.org_id AND status = 'pending' RETURNING id LOOP
      PERFORM public.prov_audit(NEW.org_id, 'invitation_revoked', 'invitation', i::text,
        format('Invitation %s revoked: this sample company was reset (invite again to the current one)', i),
        jsonb_build_object('invitationId', i, 'reason', 'sample_company_reset', 'replacedBy', NEW.replaced_by));
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sample_company_retired_close_invitations() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER sample_companies_retired_close_invitations AFTER UPDATE OF retired_at ON sample_companies FOR EACH ROW EXECUTE FUNCTION sample_company_retired_close_invitations();

--> statement-breakpoint
-- Instant Rollback safety: the daily-root worker of the deployment before this branch calls merkle_days_pending
-- (drizzle/0093), not merkle_days_pending_live (0098). Were production rolled back while a sample company exists, that
-- worker would be handed a sample company's day, the 0098 trigger would refuse its root, and the pass would stop before
-- the live organisations after it. So the original function leaves sample companies out too (same signature, same
-- grants; for every other organisation the result is unchanged).
CREATE OR REPLACE FUNCTION merkle_days_pending(p_from date, p_to date) RETURNS TABLE (org_id uuid, day date, leaf_count bigint)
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
      AND NOT public.is_sample_company(c.org_id)
    ORDER BY c.day, c.org_id' USING lo, hi;
END $$;
