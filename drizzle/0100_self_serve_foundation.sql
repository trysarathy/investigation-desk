-- v1/self-serve foundation: SELF-SERVE ORGANISATIONS (anyone may create their own Clearline account; the flag
-- CLEARLINE_SELF_SIGNUP=1 turns it on) and the record of who accepted which Terms and Privacy Policy version.
-- Runs as the schema owner. ADDITIVE ONLY: two new tables, their policies and grants; no existing table, column,
-- function, policy or grant changes. The functions that write them come in the next migrations (sign-up; limits,
-- inactivity and the operator's view).
--
--  * self_serve_orgs: one row per organisation created by self sign-up (kind merchant, data mode live): its owner, the
--    country and base currency given at sign-up, its limits (50 MB of uploads, 20,000 payment rows, 5 members by
--    default; a platform operator may raise them per organisation), when anyone last signed in to it, when the
--    inactivity warning went out, and when it was suspended or deleted. An organisation WITHOUT a row here (created
--    by an invitation or by the platform console, or a sample company) is never touched by the self-serve limits or
--    the inactivity clean-up. Members may READ their own organisation's row (Settings shows usage against limits);
--    no login may write it directly.
--  * terms_acceptances: one row per acceptance of the Terms of Use and Privacy Policy (with the pilot clause: only
--    sample or anonymised data until a data agreement is signed): the user, the organisation it was given for, the
--    policy version and the time. Never updated or deleted by any login; nobody but the prov_* functions writes it.

CREATE TABLE self_serve_orgs (
  org_id uuid PRIMARY KEY REFERENCES organizations(id),
  owner_user_id text NOT NULL REFERENCES users(id),
  country text NOT NULL,
  base_currency text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  max_upload_bytes bigint NOT NULL DEFAULT 52428800,
  max_payment_rows integer NOT NULL DEFAULT 20000,
  max_members integer NOT NULL DEFAULT 5,
  limits_raised_by text REFERENCES users(id),
  limits_raised_at timestamp with time zone,
  last_active_at timestamp with time zone NOT NULL DEFAULT now(),
  inactivity_warned_at timestamp with time zone,
  suspended_at timestamp with time zone,
  suspended_by text REFERENCES users(id),
  deleted_at timestamp with time zone,
  deleted_by text REFERENCES users(id),
  deleted_reason text,
  CONSTRAINT self_serve_orgs_country_chk CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT self_serve_orgs_currency_chk CHECK (base_currency IN ('SGD', 'USD', 'AED')),
  CONSTRAINT self_serve_orgs_limits_chk CHECK (max_upload_bytes > 0 AND max_payment_rows > 0 AND max_members > 0),
  CONSTRAINT self_serve_orgs_deleted_reason_chk CHECK (deleted_reason IS NULL OR deleted_reason IN ('inactive', 'operator'))
);
--> statement-breakpoint
CREATE INDEX self_serve_orgs_owner_idx ON self_serve_orgs (owner_user_id);
--> statement-breakpoint
CREATE INDEX self_serve_orgs_created_idx ON self_serve_orgs (created_at);
--> statement-breakpoint
ALTER TABLE self_serve_orgs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE self_serve_orgs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON self_serve_orgs FROM PUBLIC;
--> statement-breakpoint
CREATE POLICY merchant_isolation ON self_serve_orgs FOR SELECT TO clearline_app USING (org_id = app_org_id() AND app_is_member(org_id));
--> statement-breakpoint
GRANT SELECT ON self_serve_orgs TO clearline_app;
--> statement-breakpoint
-- the Auditor policies every organisation table carries (drizzle/0078): an Auditor reads none of it and writes nothing
CREATE POLICY auditor_read ON self_serve_orgs AS RESTRICTIVE FOR SELECT TO clearline_app USING ((SELECT app_auditor_period()) IS NULL OR false);
--> statement-breakpoint
CREATE POLICY auditor_no_insert ON self_serve_orgs AS RESTRICTIVE FOR INSERT TO clearline_app WITH CHECK (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_update ON self_serve_orgs AS RESTRICTIVE FOR UPDATE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint
CREATE POLICY auditor_no_delete ON self_serve_orgs AS RESTRICTIVE FOR DELETE TO clearline_app USING (NOT (SELECT app_is_auditor()));
--> statement-breakpoint

CREATE TABLE terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES users(id),
  org_id uuid REFERENCES organizations(id),
  policy_version text NOT NULL,
  pilot_data_clause boolean NOT NULL,
  accepted_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT terms_acceptances_version_chk CHECK (policy_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(-draft)?$'),
  CONSTRAINT terms_acceptances_pilot_chk CHECK (pilot_data_clause)
);
--> statement-breakpoint
CREATE INDEX terms_acceptances_user_idx ON terms_acceptances (user_id, accepted_at);
--> statement-breakpoint
ALTER TABLE terms_acceptances ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE terms_acceptances FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON terms_acceptances FROM PUBLIC;
