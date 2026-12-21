-- v4 M5 part 2 (0116 follow-up). APPROVAL-ONLY: how an API key is accepted.
-- The app role cannot read a key's hash, so it asks this one question: "which organisation, member and scopes does the key
-- with this SHA-256 open?" Nothing is returned for an unknown, expired or revoked key, for a key whose creator is no longer
-- an Admin with access to every entity, or for a suspended or deleted self-serve workspace. Row-level security then applies
-- to every read as for that member; the server adds the key's own scopes on top. Records the last use, at most once a minute.
CREATE FUNCTION app_use_api_key(p_sha256 text) RETURNS TABLE (key_id uuid, org_slug text, user_id text, scopes text[])
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE k public.api_keys%ROWTYPE;
BEGIN
  SELECT a.* INTO k FROM public.api_keys a
   WHERE a.key_sha256 = p_sha256 AND a.revoked_at IS NULL AND a.expires_at > now()
     AND EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.org_id = a.org_id AND m.user_id = a.created_by
                 AND m.role = 'admin' AND m.revoked_at IS NULL AND NOT m.entity_scoped)
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = a.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL));
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.api_keys a SET last_used_at = now() WHERE a.org_id = k.org_id AND a.id = k.id AND (a.last_used_at IS NULL OR a.last_used_at < now() - interval '1 minute');
  RETURN QUERY SELECT k.id, o.slug, k.created_by, k.scopes FROM public.organizations o WHERE o.id = k.org_id;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_use_api_key(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_use_api_key(text) TO clearline_app;
