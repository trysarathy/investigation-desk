-- v3 Step 9 (WOW 5, "expiring auditor links"; APPROVAL-ONLY: a security control). An Admin of the organisation with
-- access to every entity can end an Auditor's access early from the Evidence page, without asking support.
-- Only that one change is allowed: the app role still cannot INSERT, UPDATE or DELETE auditor_grants directly (no new
-- policy or table privilege). It calls this one function, which runs as the schema owner and:
--   * refuses unless the caller is an unscoped Admin of the context's organisation (app_is_unscoped_admin, 0077);
--   * touches only a grant of that organisation that is not yet revoked, and sets revoked_at = now() and nothing else
--     (the 0078 trigger still refuses every other change, and a second revoke);
--   * returns true when it revoked the grant, false when there was nothing to revoke (other organisation, unknown id,
--     already revoked) — the caller answers "not found" without telling the two apart.
-- Granting stays on the provisioning path (`npm run control:admin -- grant-auditor`): docs/LATER.md.
CREATE FUNCTION app_revoke_auditor_grant(p_grant uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_org_id() IS NULL OR NOT public.app_is_unscoped_admin(public.app_org_id()) THEN
    RAISE EXCEPTION 'only an Admin with access to every entity ends auditor access' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.auditor_grants SET revoked_at = now()
   WHERE id = p_grant AND org_id = public.app_org_id() AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_revoke_auditor_grant(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_revoke_auditor_grant(uuid) TO clearline_app;
