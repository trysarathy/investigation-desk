-- feat/retention-cron: deletion proof for a merchant's Admin (Settings, "Uploads and retention"). retention_runs stays
-- closed to the runtime (no table grant); this function returns only when each recent real (not dry-run) pass ran,
-- the moment it deleted as of, and whether it finished. Never the counts: those cover every organisation. The Admin's
-- own figures come from their organisation's upload_purged audit events, under row-level security.
CREATE FUNCTION retention_runs_recent(lim integer) RETURNS TABLE (finished_at timestamptz, as_of timestamptz, status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE o uuid := public.app_org_id();
BEGIN
  IF o IS NULL OR public.app_member_role(o) IS DISTINCT FROM 'admin' THEN RETURN; END IF;
  RETURN QUERY SELECT r.finished_at, r.as_of, r.status FROM public.retention_runs r WHERE NOT r.dry_run
    ORDER BY r.finished_at DESC LIMIT greatest(least(lim, 20), 1);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION retention_runs_recent(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION retention_runs_recent(integer) TO clearline_app;
