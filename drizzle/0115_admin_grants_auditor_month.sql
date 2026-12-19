-- v3 Step 9 (WOW 5, "expiring auditor links"; APPROVAL-ONLY: a security control). An Admin of the organisation with
-- access to every entity gives a person who is ALREADY an Auditor of the organisation access to more months, from the
-- Evidence page, without asking support. Making someone an Auditor for the first time (a new account and membership)
-- stays on the provisioning path (`npm run control:admin -- grant-auditor`): docs/LATER.md.
-- The app role still cannot INSERT, UPDATE or DELETE auditor_grants directly (no new policy or table privilege). It
-- calls this one function, which runs as the schema owner and:
--   * refuses unless the caller is an unscoped Admin of the context's organisation (app_is_unscoped_admin, 0077);
--   * refuses unless p_user holds an active 'auditor' membership of that organisation (never another role, never
--     another organisation);
--   * inserts exactly one grant; the 0078 checks still hold (whole months, at most twelve, expiry at most 90 days);
--   * records granted_by as 'admin:' || the caller's user id.
CREATE FUNCTION app_grant_auditor_months(p_user text, p_from date, p_to date, p_expires timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g uuid;
BEGIN
  IF public.app_org_id() IS NULL OR NOT public.app_is_unscoped_admin(public.app_org_id()) THEN
    RAISE EXCEPTION 'only an Admin with access to every entity gives auditor access' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.org_id = public.app_org_id() AND m.user_id = p_user
                  AND m.role = 'auditor' AND m.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'not an auditor of this organisation' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.auditor_grants (org_id, user_id, period_start, period_end, expires_at, granted_by)
  VALUES (public.app_org_id(), p_user, p_from, p_to, p_expires, 'admin:' || public.app_user_id())
  RETURNING id INTO g;
  RETURN g;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_grant_auditor_months(text, date, date, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_grant_auditor_months(text, date, date, timestamptz) TO clearline_app;
