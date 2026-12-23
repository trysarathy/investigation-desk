-- v4 Settings > Confirmation depths (brief: "the confirmation depth is configurable per chain"; decision B134).
-- APPROVAL-ONLY: a new organisation table.
--   * One row per organisation and network: the depth this organisation wants before a transfer on that network counts
--     as final. It can only RAISE the network's stored minimum (network_config), never lower it: the trigger compares
--     with network_config on every write, so a lower value is refused by the database whatever the app sends.
--   * Only an Admin with access to every entity writes it (the depth is organisation-wide), one revision at a time.
--   * Read by every member (not by an Auditor, like every organisation table since 0114) and by server code that set only the organisation (the chain pass, the matching run).
--   * Nothing is ever deleted: "back to the minimum" is a new revision equal to the minimum.
CREATE TABLE "org_network_depth" (
	"org_id" uuid NOT NULL,
	"network" text NOT NULL,
	"confirmations_required" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_network_depth_pk" PRIMARY KEY("org_id","network"),
	CONSTRAINT "org_network_depth_conf_chk" CHECK ("confirmations_required" between 1 and 10000)
);
--> statement-breakpoint
ALTER TABLE "org_network_depth" ADD CONSTRAINT "org_network_depth_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "org_network_depth" ADD CONSTRAINT "org_network_depth_network_fk" FOREIGN KEY ("network") REFERENCES "public"."network_config"("network") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "org_network_depth" ADD CONSTRAINT "org_network_depth_user_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION check_org_network_depth() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE floor_depth integer;
BEGIN
  SELECT n.confirmations_required INTO floor_depth FROM public.network_config n WHERE n.network = NEW.network;
  IF floor_depth IS NOT NULL AND NEW.confirmations_required < floor_depth THEN
    RAISE EXCEPTION 'a confirmation depth is only ever raised: % needs at least % blocks', NEW.network, floor_depth USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.org_id <> OLD.org_id OR NEW.network <> OLD.network THEN
      RAISE EXCEPTION 'a confirmation depth belongs to its organisation and network' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'a confirmation depth changes one revision at a time (expected %)', OLD.revision + 1 USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.revision <> 1 THEN
    RAISE EXCEPTION 'a confirmation depth starts at revision 1' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER org_network_depth_change BEFORE INSERT OR UPDATE ON org_network_depth FOR EACH ROW EXECUTE FUNCTION check_org_network_depth();
--> statement-breakpoint
ALTER TABLE org_network_depth ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE org_network_depth FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_network_depth_read ON org_network_depth FOR SELECT
  USING (org_id = app_org_id() AND (app_user_id() IS NULL OR app_is_member(org_id)));
--> statement-breakpoint
CREATE POLICY org_network_depth_insert ON org_network_depth FOR INSERT
  WITH CHECK (org_id = app_org_id() AND updated_by_user_id = app_user_id() AND app_is_unscoped_admin(org_id));
--> statement-breakpoint
CREATE POLICY org_network_depth_update ON org_network_depth FOR UPDATE
  USING (org_id = app_org_id() AND app_is_unscoped_admin(org_id))
  WITH CHECK (org_id = app_org_id() AND updated_by_user_id = app_user_id() AND app_is_unscoped_admin(org_id));
--> statement-breakpoint
-- The public demo visitor sees a row only when the person who saved it is one it may see (0122: one policy per table naming a person).
CREATE POLICY public_demo_authors ON org_network_depth AS RESTRICTIVE FOR SELECT TO clearline_app
  USING ((SELECT app_user_id()) IS DISTINCT FROM 'svc-demo-visitor' OR public_demo_may_see(updated_by_user_id));
--> statement-breakpoint
CREATE POLICY auditor_read ON org_network_depth AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON org_network_depth AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON org_network_depth AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON org_network_depth AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
GRANT SELECT, INSERT ON org_network_depth TO clearline_app;
--> statement-breakpoint
GRANT UPDATE (confirmations_required, revision, updated_by_user_id, updated_at) ON org_network_depth TO clearline_app;
--> statement-breakpoint
-- A self-serve workspace past its retention or erased writes nothing (0100), like every organisation table.
CREATE TRIGGER org_network_depth_self_serve_writable BEFORE INSERT OR UPDATE OR DELETE ON org_network_depth FOR EACH STATEMENT EXECUTE FUNCTION self_serve_writable();
