-- v4 M5 part 4 (founder brief §8: "signed webhooks with a retry log"; mockup 07-developers). APPROVAL-ONLY: two new
-- organisation tables, their write functions, and one question for the job worker's login.
--   * webhook_endpoints: where an Admin with access to every entity wants to be told. The signing secret is stored sealed
--     with the organisation's own key (secret_enc); the server refuses to add an endpoint when no key service is set up.
--   * webhook_deliveries: one row per event and endpoint. webhook_attempts: the retry log, one row per try, never changed.
--   * A row holds ids, a status word and times. No amount, address, name or response body.
--   * The app role writes none of the three. Endpoints and attempts are written by functions that refuse anyone but that
--     Admin; events are queued by the member whose reconciliation made them, in the same transaction, so a run that fails
--     sends nothing. The worker's login only learns which organisations have something due, and an Admin to act as.
CREATE TABLE "webhook_endpoints" (
	"org_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"url" text NOT NULL,
	"events" text[] NOT NULL,
	"secret_enc" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "webhook_endpoints_org_id_id_pk" PRIMARY KEY("org_id","id"),
	CONSTRAINT "webhook_endpoints_url_chk" CHECK (length("url") between 12 and 500 AND "url" LIKE 'https://%'),
	CONSTRAINT "webhook_endpoints_events_chk" CHECK (cardinality("events") between 1 and 3 AND "events" <@ ARRAY['payment.matched','exception.created','sync.completed']::text[]),
	CONSTRAINT "webhook_endpoints_secret_chk" CHECK (length("secret_enc") between 40 and 1000 AND "secret_enc" NOT LIKE '%whsec_%')
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"org_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"record_id" text NOT NULL,
	"entity_id" text,
	"record_status" text NOT NULL,
	"event_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "webhook_deliveries_org_id_id_pk" PRIMARY KEY("org_id","id"),
	CONSTRAINT "webhook_deliveries_type_chk" CHECK ("event_type" in ('payment.matched','exception.created','sync.completed')),
	CONSTRAINT "webhook_deliveries_text_chk" CHECK (length("record_id") between 1 and 200 AND length("record_status") between 1 and 40),
	CONSTRAINT "webhook_deliveries_state_chk" CHECK ("state" in ('waiting','delivered','failed','cancelled') AND ("state" = 'waiting') = ("next_attempt_at" IS NOT NULL)),
	CONSTRAINT "webhook_deliveries_attempts_chk" CHECK ("attempts" between 0 and 20)
);
--> statement-breakpoint
CREATE TABLE "webhook_attempts" (
	"org_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"http_status" integer,
	"error" text,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "webhook_attempts_org_id_delivery_id_attempt_pk" PRIMARY KEY("org_id","delivery_id","attempt"),
	CONSTRAINT "webhook_attempts_result_chk" CHECK (("http_status" IS NULL) <> ("error" IS NULL) AND ("http_status" IS NULL OR "http_status" between 100 and 599) AND ("error" IS NULL OR "error" ~ '^[a-z_]{1,40}$') AND "duration_ms" between 0 and 600000)
);
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_fk" FOREIGN KEY ("org_id","endpoint_id") REFERENCES "public"."webhook_endpoints"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "webhook_attempts" ADD CONSTRAINT "webhook_attempts_delivery_fk" FOREIGN KEY ("org_id","delivery_id") REFERENCES "public"."webhook_deliveries"("org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("next_attempt_at") WHERE "state" = 'waiting';
--> statement-breakpoint
CREATE INDEX "webhook_deliveries_recent_idx" ON "webhook_deliveries" USING btree ("org_id","event_at" DESC);
--> statement-breakpoint
CREATE INDEX "webhook_attempts_recent_idx" ON "webhook_attempts" USING btree ("org_id","at" DESC);
--> statement-breakpoint
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['webhook_endpoints','webhook_deliveries','webhook_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('CREATE POLICY webhook_admin_read ON %I FOR SELECT USING (org_id = app_org_id() AND app_is_unscoped_admin(org_id))', tbl);
    EXECUTE format('CREATE POLICY auditor_read ON %I AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false)', tbl);
    EXECUTE format('CREATE POLICY auditor_no_insert ON %I AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()))', tbl);
    EXECUTE format('CREATE POLICY auditor_no_update ON %I AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()))', tbl);
    EXECUTE format('CREATE POLICY auditor_no_delete ON %I AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()))', tbl);
    EXECUTE format('GRANT SELECT ON %I TO clearline_app', tbl);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', tbl || '_no_delete', tbl);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable()', tbl || '_self_serve_writable', tbl);
  END LOOP;
END $$;
--> statement-breakpoint
-- Only an Admin with every entity reads these rows, so this changes nothing today; it is the same second wall as every table with an entity.
CREATE POLICY entity_scope ON webhook_deliveries AS RESTRICTIVE FOR ALL TO clearline_app
  USING ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]))
  WITH CHECK ((SELECT app_entity_scope()) IS NULL OR entity_id = ANY ((SELECT app_entity_scope())::text[]));
--> statement-breakpoint
CREATE TRIGGER webhook_attempts_no_change BEFORE UPDATE ON webhook_attempts FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE FUNCTION keep_webhook() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'webhook_endpoints' THEN
    IF (to_jsonb(NEW) - 'removed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'removed_at') THEN RAISE EXCEPTION 'a webhook endpoint never changes; remove it and add a new one' USING ERRCODE = 'check_violation'; END IF;
    IF OLD.removed_at IS NOT NULL THEN RAISE EXCEPTION 'a removed webhook endpoint is never restored' USING ERRCODE = 'check_violation'; END IF;
  ELSE
    IF (to_jsonb(NEW) - ARRAY['state','attempts','next_attempt_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','attempts','next_attempt_at']) THEN
      RAISE EXCEPTION 'a webhook event never changes' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.state <> 'waiting' THEN RAISE EXCEPTION 'a finished webhook delivery never changes' USING ERRCODE = 'check_violation'; END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER webhook_endpoints_keep BEFORE UPDATE ON webhook_endpoints FOR EACH ROW EXECUTE FUNCTION keep_webhook();
--> statement-breakpoint
CREATE TRIGGER webhook_deliveries_keep BEFORE UPDATE ON webhook_deliveries FOR EACH ROW EXECUTE FUNCTION keep_webhook();
--> statement-breakpoint
CREATE FUNCTION webhook_admin_org() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_org_id() IS NULL OR NOT public.app_is_unscoped_admin(public.app_org_id()) THEN
    RAISE EXCEPTION 'only an Admin with access to every entity manages webhooks' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.app_org_id();
END $$;
--> statement-breakpoint
-- False when the organisation already has 10 endpoints, or already sends to this address.
CREATE FUNCTION app_add_webhook_endpoint(p_id uuid, p_url text, p_events text[], p_secret_enc text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.webhook_admin_org();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('webhooks|' || o::text));
  IF (SELECT count(*) FROM public.webhook_endpoints WHERE org_id = o AND removed_at IS NULL) >= 10
     OR EXISTS (SELECT 1 FROM public.webhook_endpoints WHERE org_id = o AND removed_at IS NULL AND url = p_url) THEN RETURN false; END IF;
  INSERT INTO public.webhook_endpoints (org_id, id, url, events, secret_enc, created_by) VALUES (o, p_id, p_url, p_events, p_secret_enc, public.app_user_id());
  RETURN true;
END $$;
--> statement-breakpoint
-- Removing an endpoint also stops everything still waiting for it.
CREATE FUNCTION app_remove_webhook_endpoint(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.webhook_admin_org();
BEGIN
  UPDATE public.webhook_endpoints SET removed_at = now() WHERE org_id = o AND id = p_id AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.webhook_deliveries SET state = 'cancelled', next_attempt_at = NULL WHERE org_id = o AND endpoint_id = p_id AND state = 'waiting';
  RETURN true;
END $$;
--> statement-breakpoint
-- Which events anyone in this organisation listens to: a run asks first, so it does no extra work when nobody does.
CREATE FUNCTION app_webhook_events() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT e), '{}') FROM public.webhook_endpoints w, unnest(w.events) e
   WHERE w.org_id = public.app_org_id() AND w.removed_at IS NULL AND public.app_is_member(w.org_id)
$$;
--> statement-breakpoint
-- p_events: [{ "type", "record", "entity", "status" }]. One event id per event, one row per endpoint that listens to it.
CREATE FUNCTION app_queue_webhooks(p_events jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.app_org_id(); n integer;
BEGIN
  IF o IS NULL OR NOT public.app_is_member(o) OR public.app_is_auditor() THEN RAISE EXCEPTION 'not a member who can queue webhooks' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.webhook_deliveries (org_id, endpoint_id, event_id, event_type, record_id, entity_id, record_status)
  SELECT o, w.id, e.event_id, e.type, e.record, e.entity, e.status
    FROM (SELECT gen_random_uuid() AS event_id, x.* FROM jsonb_to_recordset(p_events) AS x(type text, record text, entity text, status text)) e
    JOIN public.webhook_endpoints w ON w.org_id = o AND w.removed_at IS NULL AND e.type = ANY (w.events);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
-- Take what is due. Each row is held for two minutes: if the sender dies, another one tries again, so a receiver can see
-- the same event twice (same id). SKIP LOCKED keeps two senders off the same row.
CREATE FUNCTION app_take_webhooks(p_at timestamp with time zone, p_limit integer) RETURNS SETOF webhook_deliveries
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.webhook_admin_org();
BEGIN
  RETURN QUERY UPDATE public.webhook_deliveries d SET next_attempt_at = p_at + interval '2 minutes'
   WHERE d.org_id = o AND d.id IN (SELECT q.id FROM public.webhook_deliveries q WHERE q.org_id = o AND q.state = 'waiting' AND q.next_attempt_at <= p_at
                                   ORDER BY q.next_attempt_at, q.event_at LIMIT greatest(least(p_limit, 100), 1) FOR UPDATE SKIP LOCKED)
  RETURNING d.*;
END $$;
--> statement-breakpoint
-- Write one try into the log and move the delivery on. False when it was already finished (its endpoint was removed, or another sender won).
CREATE FUNCTION app_record_webhook_attempt(p_delivery uuid, p_attempt integer, p_at timestamp with time zone, p_status integer, p_error text, p_ms integer, p_next timestamp with time zone) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o uuid := public.webhook_admin_org(); ok boolean := p_status IS NOT NULL AND p_status BETWEEN 200 AND 299;
BEGIN
  UPDATE public.webhook_deliveries SET attempts = p_attempt, state = CASE WHEN ok THEN 'delivered' WHEN p_next IS NULL THEN 'failed' ELSE 'waiting' END, next_attempt_at = CASE WHEN ok THEN NULL ELSE p_next END
   WHERE org_id = o AND id = p_delivery AND state = 'waiting' AND attempts = p_attempt - 1;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.webhook_attempts (org_id, delivery_id, attempt, at, http_status, error, duration_ms) VALUES (o, p_delivery, p_attempt, p_at, p_status, p_error, p_ms);
  RETURN true;
END $$;
--> statement-breakpoint
-- For the job worker's login: organisations with something due, and one Admin with access to every entity to act as.
CREATE FUNCTION webhooks_due(p_at timestamp with time zone, p_limit integer) RETURNS TABLE (org_id uuid, acting_user text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.org_id, (SELECT min(m.user_id) FROM public.organization_memberships m WHERE m.org_id = d.org_id AND m.role = 'admin' AND m.revoked_at IS NULL AND NOT m.entity_scoped)
    FROM public.webhook_deliveries d
   WHERE d.state = 'waiting' AND d.next_attempt_at <= p_at
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = d.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL))
   GROUP BY d.org_id ORDER BY min(d.next_attempt_at) LIMIT greatest(least(p_limit, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION webhook_admin_org(), app_add_webhook_endpoint(uuid, text, text[], text), app_remove_webhook_endpoint(uuid), app_webhook_events(), app_queue_webhooks(jsonb),
  app_take_webhooks(timestamp with time zone, integer), app_record_webhook_attempt(uuid, integer, timestamp with time zone, integer, text, integer, timestamp with time zone), webhooks_due(timestamp with time zone, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_add_webhook_endpoint(uuid, text, text[], text), app_remove_webhook_endpoint(uuid), app_webhook_events(), app_queue_webhooks(jsonb),
  app_take_webhooks(timestamp with time zone, integer), app_record_webhook_attempt(uuid, integer, timestamp with time zone, integer, text, integer, timestamp with time zone) TO clearline_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION webhooks_due(timestamp with time zone, integer) TO clearline_jobs;
