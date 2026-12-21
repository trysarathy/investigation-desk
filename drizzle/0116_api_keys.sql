-- v4 M5 part 1 (founder brief §8: "scoped rotatable API keys (shown once)"; mockup 07-developers). APPROVAL-ONLY: a new
-- organisation table and a security control.
--   * Only the key's SHA-256 is stored, with the first characters and last four for display. The app role cannot even read
--     the hash column. The key itself is random (192 bits), so a plain SHA-256 is enough: there is no password to guess.
--   * Every scope reads. There is no scope that writes, because Clearline is read-only.
--   * The app role has no INSERT, UPDATE or DELETE. It calls three functions that run as the schema owner and refuse anyone
--     but an Admin of the context's organisation with access to every entity (app_is_unscoped_admin, 0077).
--   * A key always expires (30 to 365 days). Rotating makes a new key and stops the old one 24 hours later; revoking is at once.
--   * Isolation as every organisation table; only that Admin reads the list; the Auditor's four policies; the self-serve guard.
CREATE TABLE "api_keys" (
	"org_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"last4" text NOT NULL,
	"key_sha256" text NOT NULL,
	"scopes" text[] NOT NULL,
	"valid_days" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"replaced_by" uuid,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_keys_org_id_id_pk" PRIMARY KEY("org_id","id"),
	CONSTRAINT "api_keys_name_chk" CHECK (length("name") between 1 and 60 AND "name" = btrim("name")),
	CONSTRAINT "api_keys_prefix_chk" CHECK ("prefix" ~ '^cl_(live|test)_[0-9a-f]{4}$' AND "last4" ~ '^[0-9a-f]{4}$'),
	CONSTRAINT "api_keys_sha_chk" CHECK ("key_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_keys_scopes_chk" CHECK (cardinality("scopes") between 1 and 3 AND "scopes" <@ ARRAY['transfers:read','matches:read','exceptions:read']::text[]),
	CONSTRAINT "api_keys_days_chk" CHECK ("valid_days" in (30, 90, 180, 365) AND "expires_at" <= "created_at" + make_interval(days => "valid_days"))
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_sha_uq" ON "api_keys" USING btree ("key_sha256");
--> statement-breakpoint
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE api_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY api_keys_admin_read ON api_keys FOR SELECT USING (org_id = app_org_id() AND app_is_unscoped_admin(org_id));
--> statement-breakpoint
CREATE POLICY auditor_read ON api_keys AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON api_keys AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON api_keys AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON api_keys AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
-- every column but the hash
GRANT SELECT (org_id, id, name, prefix, last4, scopes, valid_days, created_by, created_at, expires_at, last_used_at, replaced_by, revoked_at) ON api_keys TO clearline_app;
--> statement-breakpoint
CREATE FUNCTION keep_api_key() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.org_id, NEW.id, NEW.name, NEW.prefix, NEW.last4, NEW.key_sha256, NEW.scopes, NEW.valid_days, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.org_id, OLD.id, OLD.name, OLD.prefix, OLD.last4, OLD.key_sha256, OLD.scopes, OLD.valid_days, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'an API key''s name, scopes and hash never change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.expires_at > OLD.expires_at THEN RAISE EXCEPTION 'an API key is never extended; rotate it' USING ERRCODE = 'check_violation'; END IF;
  IF (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) OR (OLD.replaced_by IS NOT NULL AND NEW.replaced_by IS DISTINCT FROM OLD.replaced_by) THEN
    RAISE EXCEPTION 'a revoked or replaced API key is never restored' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER api_keys_keep BEFORE UPDATE ON api_keys FOR EACH ROW EXECUTE FUNCTION keep_api_key();
--> statement-breakpoint
CREATE TRIGGER api_keys_no_delete BEFORE DELETE ON api_keys FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER api_keys_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON api_keys FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
--> statement-breakpoint
-- The caller's organisation, or a refusal. The lock keeps two requests from passing the 20-key limit together.
CREATE FUNCTION api_key_admin_org() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_org_id() IS NULL OR NOT public.app_is_unscoped_admin(public.app_org_id()) THEN
    RAISE EXCEPTION 'only an Admin with access to every entity manages API keys' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('api_keys|' || public.app_org_id()::text));
  RETURN public.app_org_id();
END $$;
--> statement-breakpoint
-- Returns the new key's id, or null when the organisation already has 20 working keys.
CREATE FUNCTION app_create_api_key(p_name text, p_prefix text, p_last4 text, p_sha256 text, p_scopes text[], p_days integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.api_key_admin_org(); k uuid;
BEGIN
  IF (SELECT count(*) FROM public.api_keys WHERE org_id = o AND revoked_at IS NULL AND expires_at > now()) >= 20 THEN RETURN NULL; END IF;
  INSERT INTO public.api_keys (org_id, name, prefix, last4, key_sha256, scopes, valid_days, created_by, expires_at)
  VALUES (o, p_name, p_prefix, p_last4, p_sha256, p_scopes, p_days, public.app_user_id(), now() + make_interval(days => p_days)) RETURNING id INTO k;
  RETURN k;
END $$;
--> statement-breakpoint
-- Same name, scopes and length; the old key stops 24 hours from now (or at its own expiry, when sooner). Null = nothing to rotate.
CREATE FUNCTION app_rotate_api_key(p_key uuid, p_prefix text, p_last4 text, p_sha256 text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.api_key_admin_org(); old public.api_keys%ROWTYPE; k uuid;
BEGIN
  SELECT * INTO old FROM public.api_keys WHERE org_id = o AND id = p_key AND revoked_at IS NULL AND replaced_by IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.api_keys (org_id, name, prefix, last4, key_sha256, scopes, valid_days, created_by, expires_at)
  VALUES (o, old.name, p_prefix, p_last4, p_sha256, old.scopes, old.valid_days, public.app_user_id(), now() + make_interval(days => old.valid_days)) RETURNING id INTO k;
  UPDATE public.api_keys SET replaced_by = k, expires_at = least(expires_at, now() + interval '24 hours') WHERE org_id = o AND id = p_key;
  RETURN k;
END $$;
--> statement-breakpoint
CREATE FUNCTION app_revoke_api_key(p_key uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.api_key_admin_org(); n integer;
BEGIN
  UPDATE public.api_keys SET revoked_at = now() WHERE org_id = o AND id = p_key AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION api_key_admin_org(), app_create_api_key(text, text, text, text, text[], integer), app_rotate_api_key(uuid, text, text, text), app_revoke_api_key(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_create_api_key(text, text, text, text, text[], integer), app_rotate_api_key(uuid, text, text, text), app_revoke_api_key(uuid) TO clearline_app;
