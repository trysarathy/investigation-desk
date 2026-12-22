-- v4 M5 (mockup 07-developers, the "Logs" tab; decision B121). APPROVAL-ONLY: a new organisation table.
--   * One row for each /v1 request made with a working key: when, which key, method, path (never the query string, never
--     the key, never the caller's address), the HTTP status and how long it took. A request with no working key belongs
--     to no organisation and is not recorded here (it is counted by the per-address limit instead).
--   * The app role cannot write the table. It calls app_log_api_request, which runs as the schema owner, takes the
--     organisation from the key itself and keeps 30 days: older rows of that organisation go in the same call.
--   * Only an Admin with access to every entity reads it (the same reader as api_keys); the Auditor's four policies.
CREATE TABLE "api_request_log" (
	"org_id" uuid NOT NULL,
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"key_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"status" smallint NOT NULL,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "api_request_log_org_id_id_pk" PRIMARY KEY("org_id","id"),
	CONSTRAINT "api_request_log_method_chk" CHECK ("method" in ('GET', 'HEAD')),
	CONSTRAINT "api_request_log_path_chk" CHECK ("path" ~ '^/v1/[a-z_]{1,40}$'),
	CONSTRAINT "api_request_log_status_chk" CHECK ("status" between 100 and 599),
	CONSTRAINT "api_request_log_ms_chk" CHECK ("duration_ms" between 0 and 600000)
);
--> statement-breakpoint
ALTER TABLE "api_request_log" ADD CONSTRAINT "api_request_log_key_fk" FOREIGN KEY ("org_id", "key_id") REFERENCES "public"."api_keys"("org_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "api_request_log_org_at_idx" ON "api_request_log" USING btree ("org_id", "at" DESC);
--> statement-breakpoint
ALTER TABLE api_request_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE api_request_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY api_request_log_admin_read ON api_request_log FOR SELECT USING (org_id = app_org_id() AND app_is_unscoped_admin(org_id));
--> statement-breakpoint
CREATE POLICY auditor_read ON api_request_log AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON api_request_log AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON api_request_log AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON api_request_log AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT ON api_request_log TO clearline_app;
--> statement-breakpoint
CREATE TRIGGER api_request_log_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON api_request_log FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
--> statement-breakpoint
-- Records one request of the key p_key (the id app_use_api_key returned). Nothing for an unknown key. Returns whether it wrote.
CREATE FUNCTION app_log_api_request(p_key uuid, p_method text, p_path text, p_status integer, p_ms integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid;
BEGIN
  SELECT a.org_id INTO o FROM public.api_keys a WHERE a.id = p_key;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.api_request_log WHERE org_id = o AND at < now() - interval '30 days';
  INSERT INTO public.api_request_log (org_id, key_id, method, path, status, duration_ms) VALUES (o, p_key, p_method, p_path, p_status, least(greatest(p_ms, 0), 600000));
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_log_api_request(uuid, text, text, integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_log_api_request(uuid, text, text, integer, integer) TO clearline_app;
