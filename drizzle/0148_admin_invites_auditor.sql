-- v4 M5 (brief §9 roles "Admin, Finance, Viewer, Auditor read-only"; spec §3 WOW 5), decision B268. APPROVAL-ONLY:
-- a security control. An unscoped Admin of the organisation can now invite a NEW Auditor from the Admin page, the way
-- they already invite every other role. Until now a first-time Auditor needed support's provisioning CLI
-- (`grant-auditor`, docs/LATER.md).
-- Only the role list of prov_member_invite (drizzle/0088) changes; everything else is unchanged:
--   * still only an active UNSCOPED Admin of app_org_id() (prov_admin_org(), drizzle/0069), audited, at most 7 days,
--     refused for someone who is already a member (an Auditor needs a separate account, as the CLI says);
--   * accepting the invitation makes an Auditor membership and NO auditor_grants row. With no grant,
--     app_auditor_period() is 'empty' (drizzle/0078), so the new Auditor sees no month at all, exactly like an Auditor
--     whose grant expired. Months are given separately on the Evidence page (app_grant_auditor_months, drizzle/0115),
--     whose caps still hold: whole months, at most twelve, access for at most 90 days.
--   * the app role gets no new table privilege or policy.
CREATE OR REPLACE FUNCTION prov_member_invite(p_email text, p_role text, p_token_sha256 text, p_expires_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.prov_admin_org();
BEGIN
  IF p_role NOT IN ('admin', 'payment_ops', 'finance', 'approver', 'viewer', 'auditor') THEN PERFORM public.prov_invalid('role is one of admin, payment_ops, finance, approver, viewer, auditor'); END IF;
  RETURN public.prov_insert_invitation(o, p_email, p_role, p_token_sha256, p_expires_at, 'merchant_admin');
END $$;
