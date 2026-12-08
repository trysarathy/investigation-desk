-- feat/bvnk: named provider connectors (BVNK first) on the provider API adapter (0075/0076). Runs as the schema owner.
--
-- * A connection now names its connector: 'generic' (as before: configuration + server-secret REFERENCES) or 'bvnk'.
--   A named connector has no secret reference: its credentials are stored per merchant connection in
--   provider_api_credentials, as ONE value encrypted under the KMS master key (CLEARLINE_KMS_KEYS; the wrap context
--   binds organisation + connection). The CHECK on that column accepts only the KMS's wrapped formats, so plaintext
--   can never be stored. Set or replaced by the signed-in merchant Admin only; never deleted (a connection is disabled).
-- * A pull records the date range a person asked for (inclusive days).
-- * A named connector's verified webhook delivery is kept, encrypted the same way, so the next pull processes its
--   transaction exactly like one read from the API. Generic connections keep storing no body (0075).

ALTER TABLE "provider_api_connections" ADD COLUMN "connector" text DEFAULT 'generic' NOT NULL;
--> statement-breakpoint
ALTER TABLE "provider_api_connections" ADD CONSTRAINT "provider_api_connections_connector_chk" CHECK ("connector" in ('generic','bvnk'));
--> statement-breakpoint
ALTER TABLE "provider_api_connections" ALTER COLUMN "api_key_ref" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "provider_api_connections" ADD CONSTRAINT "provider_api_connections_key_source_chk" CHECK (("connector" = 'generic') = ("api_key_ref" IS NOT NULL) AND ("connector" = 'generic' OR "webhook_secret_ref" IS NULL));
--> statement-breakpoint

ALTER TABLE "provider_pulls" ADD COLUMN "range_from" date;
--> statement-breakpoint
ALTER TABLE "provider_pulls" ADD COLUMN "range_to" date;
--> statement-breakpoint
-- a named connector's pull: records it left out (not money into the merchant) and webhook events that no longer open
ALTER TABLE "provider_pulls" ADD COLUMN "skipped_records" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "provider_pulls" ADD COLUMN "unreadable_events" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "provider_pulls" ADD CONSTRAINT "provider_pulls_skipped_chk" CHECK ("skipped_records" >= 0 AND "unreadable_events" >= 0);
--> statement-breakpoint
GRANT UPDATE (skipped_records, unreadable_events) ON provider_pulls TO clearline_app;
--> statement-breakpoint
ALTER TABLE "provider_pulls" ADD CONSTRAINT "provider_pulls_range_chk" CHECK (("range_from" IS NULL) = ("range_to" IS NULL) AND ("range_from" IS NULL OR "range_from" <= "range_to"));
--> statement-breakpoint

ALTER TABLE "provider_webhook_events" ADD COLUMN "payload_kek_id" text;
--> statement-breakpoint
ALTER TABLE "provider_webhook_events" ADD COLUMN "payload_sealed" text;
--> statement-breakpoint
ALTER TABLE "provider_webhook_events" ADD CONSTRAINT "provider_webhook_events_payload_chk" CHECK (("payload_kek_id" IS NULL) = ("payload_sealed" IS NULL)
  AND ("payload_sealed" IS NULL OR ("payload_sealed" ~ '^(lk1|hk1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' AND length("payload_sealed") <= 400000)));
--> statement-breakpoint

CREATE TABLE "provider_api_credentials" (
	"org_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"entity_id" text NOT NULL,
	"kek_id" text NOT NULL,
	"sealed" text NOT NULL,
	"webhook_secret_set" boolean NOT NULL,
	"webhook_sealed" text,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_api_credentials_pk" PRIMARY KEY("org_id","connection_id"),
	CONSTRAINT "provider_api_credentials_kek_chk" CHECK ("kek_id" ~ '^[A-Za-z0-9_-]{1,40}$'),
	CONSTRAINT "provider_api_credentials_sealed_chk" CHECK ("sealed" ~ '^(lk1|hk1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' AND length("sealed") <= 8000),
	-- the webhook's key is sealed on its own, so a webhook delivery never opens the API key
	CONSTRAINT "provider_api_credentials_webhook_chk" CHECK ("webhook_secret_set" = ("webhook_sealed" IS NOT NULL)
	  AND ("webhook_sealed" IS NULL OR ("webhook_sealed" ~ '^(lk1|hk1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' AND length("webhook_sealed") <= 4000)))
);
--> statement-breakpoint
ALTER TABLE "provider_api_credentials" ADD CONSTRAINT "provider_api_credentials_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_api_credentials" ADD CONSTRAINT "provider_api_credentials_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_api_credentials" ADD CONSTRAINT "provider_api_credentials_connection_fk" FOREIGN KEY ("org_id","connection_id") REFERENCES "public"."provider_api_connections"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_api_credentials" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "provider_api_credentials" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON "provider_api_credentials" USING (org_id = app_org_id() AND app_is_member(org_id)) WITH CHECK (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
CREATE POLICY entity_scope ON "provider_api_credentials" AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
-- the Auditor policies every organisation table carries (drizzle/0078): an Auditor reads no credential and writes nothing
CREATE POLICY auditor_read ON provider_api_credentials AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON provider_api_credentials AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON provider_api_credentials AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON provider_api_credentials AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint

CREATE FUNCTION check_provider_api_credentials() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE conn record; app boolean := pg_has_role(session_user, 'clearline_app', 'MEMBER');
BEGIN
  SELECT * INTO conn FROM public.provider_api_connections c WHERE c.org_id = NEW.org_id AND c.id = NEW.connection_id;
  IF conn.id IS NULL OR conn.status <> 'active' OR conn.connector = 'generic' OR NEW.entity_id IS DISTINCT FROM conn.entity_id THEN
    RAISE EXCEPTION 'credentials belong to an active named-connector connection, for its entity' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.org_id, NEW.connection_id, NEW.entity_id) IS DISTINCT FROM (OLD.org_id, OLD.connection_id, OLD.entity_id) THEN
    RAISE EXCEPTION 'credentials stay with their connection' USING ERRCODE = 'check_violation';
  END IF;
  IF app AND (NEW.set_by IS DISTINCT FROM public.app_user_id() OR NOT EXISTS (
       SELECT 1 FROM public.organization_memberships m WHERE m.org_id = NEW.org_id AND m.user_id = NEW.set_by AND m.role = 'admin' AND m.revoked_at IS NULL)) THEN
    RAISE EXCEPTION 'provider credentials are set by the signed-in merchant Admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER provider_api_credentials_check BEFORE INSERT OR UPDATE ON provider_api_credentials FOR EACH ROW EXECUTE FUNCTION check_provider_api_credentials();
--> statement-breakpoint
CREATE TRIGGER provider_api_credentials_no_delete BEFORE DELETE ON provider_api_credentials FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
GRANT SELECT, INSERT ON provider_api_credentials TO clearline_app;
--> statement-breakpoint
GRANT UPDATE (kek_id, sealed, webhook_secret_set, webhook_sealed, set_by, set_at) ON provider_api_credentials TO clearline_app;
--> statement-breakpoint

-- The connector joins the facts a connection never changes (0076's rule, one column more).
CREATE OR REPLACE FUNCTION check_provider_api_connection() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE merchant record; app boolean := pg_has_role(session_user, 'clearline_app', 'MEMBER');
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT kind, provider_org_id INTO merchant FROM public.organizations WHERE id = NEW.org_id;
    IF merchant.kind IS DISTINCT FROM 'merchant' OR merchant.provider_org_id IS NULL OR NEW.provider_org_id IS DISTINCT FROM merchant.provider_org_id THEN
      RAISE EXCEPTION 'a provider API connection belongs to a merchant and reads its own provider only' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'active' OR NEW.disabled_at IS NOT NULL OR NEW.disabled_by IS NOT NULL THEN
      RAISE EXCEPTION 'a provider API connection starts active' USING ERRCODE = 'check_violation';
    END IF;
    IF app AND (NEW.created_by IS DISTINCT FROM public.app_user_id() OR NOT EXISTS (
         SELECT 1 FROM public.organization_memberships m WHERE m.org_id = NEW.org_id AND m.user_id = NEW.created_by AND m.role = 'admin' AND m.revoked_at IS NULL)) THEN
      RAISE EXCEPTION 'a provider API connection is created by the signed-in merchant Admin' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.org_id, NEW.id, NEW.entity_id, NEW.provider_org_id, NEW.name, NEW.file_type, NEW.template_name, NEW.config::text, NEW.api_key_ref, NEW.webhook_secret_ref, NEW.connector, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.org_id, OLD.id, OLD.entity_id, OLD.provider_org_id, OLD.name, OLD.file_type, OLD.template_name, OLD.config::text, OLD.api_key_ref, OLD.webhook_secret_ref, OLD.connector, OLD.created_by, OLD.created_at)
     OR OLD.status <> 'active' OR NEW.status <> 'disabled' THEN
    RAISE EXCEPTION 'a provider API connection never changes; it can only be disabled, once (a change is a new connection)' USING ERRCODE = 'check_violation';
  END IF;
  IF app AND (NEW.disabled_by IS DISTINCT FROM public.app_user_id() OR NOT EXISTS (
       SELECT 1 FROM public.organization_memberships m WHERE m.org_id = NEW.org_id AND m.user_id = NEW.disabled_by AND m.role = 'admin' AND m.revoked_at IS NULL)) THEN
    RAISE EXCEPTION 'a provider API connection is disabled by the signed-in merchant Admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- The payload joins the facts a webhook event never changes.
CREATE OR REPLACE FUNCTION check_provider_webhook_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pull record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.pull_id IS NOT NULL THEN RAISE EXCEPTION 'a webhook event arrives pending' USING ERRCODE = 'check_violation'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.org_id, NEW.connection_id, NEW.event_id, NEW.entity_id, NEW.body_sha256, NEW.signed_at, NEW.received_at, NEW.payload_kek_id, NEW.payload_sealed)
     IS DISTINCT FROM (OLD.org_id, OLD.connection_id, OLD.event_id, OLD.entity_id, OLD.body_sha256, OLD.signed_at, OLD.received_at, OLD.payload_kek_id, OLD.payload_sealed)
     OR OLD.pull_id IS NOT NULL OR NEW.pull_id IS NULL THEN
    RAISE EXCEPTION 'a webhook event is attached to one pull, once, and otherwise never changes' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO pull FROM public.provider_pulls p WHERE p.org_id = NEW.org_id AND p.id = NEW.pull_id;
  IF pull.id IS NULL OR pull.connection_id IS DISTINCT FROM NEW.connection_id THEN
    RAISE EXCEPTION 'a webhook event is attached to a pull of its own connection' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- The webhook receiver for named connectors (no tenant context: the delivery is not signed in). The target lookup
-- returns only the connection's ENCRYPTED webhook key (the web app opens it with the KMS master key); never the API
-- key and never plaintext.
CREATE FUNCTION provider_connector_webhook_target(conn uuid) RETURNS TABLE (org_id uuid, connector text, kek_id text, sealed text) LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.org_id, c.connector, k.kek_id, k.webhook_sealed FROM public.provider_api_connections c
  JOIN public.provider_api_credentials k ON k.org_id = c.org_id AND k.connection_id = c.id
  WHERE c.id = conn AND c.status = 'active' AND c.connector <> 'generic' AND k.webhook_secret_set
$$;
--> statement-breakpoint
CREATE FUNCTION provider_connector_webhook_record(conn uuid, event text, body_sha text, signed timestamptz, kek text, payload text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c record; n integer;
BEGIN
  SELECT x.* INTO c FROM public.provider_api_connections x JOIN public.provider_api_credentials k ON k.org_id = x.org_id AND k.connection_id = x.id
    WHERE x.id = conn AND x.status = 'active' AND x.connector <> 'generic' AND k.webhook_secret_set;
  IF c.id IS NULL THEN RETURN 'refused'; END IF;
  INSERT INTO public.provider_webhook_events (org_id, connection_id, event_id, entity_id, body_sha256, signed_at, payload_kek_id, payload_sealed)
    VALUES (c.org_id, c.id, event, c.entity_id, body_sha, signed, kek, payload) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
    VALUES (c.org_id, 'server', NULL, CASE WHEN n = 1 THEN 'provider_webhook_received' ELSE 'provider_webhook_duplicate' END, 'provider_api_connection', c.id::text,
      CASE WHEN n = 1 THEN 'Provider webhook received (signature verified); its transaction joins the next pull' ELSE 'Provider webhook delivered again (same event id); not processed twice' END,
      now(), jsonb_build_object('connectionId', c.id, 'bodySha256', body_sha, 'connector', c.connector));
  RETURN CASE WHEN n = 1 THEN 'accepted' ELSE 'duplicate' END;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION provider_connector_webhook_target(uuid), provider_connector_webhook_record(uuid, text, text, timestamptz, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION provider_connector_webhook_target(uuid), provider_connector_webhook_record(uuid, text, text, timestamptz, text, text) TO clearline_app;
