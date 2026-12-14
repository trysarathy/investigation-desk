-- fix/sample-company-server-build (part 2): nobody is invited into a sample company before it is finished (the
-- operator's open tab used to be the only thing building it, so a "0 of 98" company could already have guests).
-- Runs as the schema owner. ADDITIVE ONLY: two functions of drizzle/0099 replaced with the same signatures.
-- Invitations (drizzle/0099, same signatures): the invite list leaves out retired AND unfinished sample companies, and
-- no invitation to either can be written by any path. The operator's own Admin membership (made at create) is not an
-- invitation and is unchanged; a reset still moves the real members when the new company finishes.
CREATE OR REPLACE FUNCTION prov_platform_invite_targets() RETURNS TABLE (id uuid, slug text, name text, kind text, data_mode text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.prov_require_platform_operator();
  RETURN QUERY SELECT o.id, o.slug, o.name, o.kind, o.data_mode FROM public.organizations o
  WHERE o.data_mode IN ('live', 'sample_company')
    AND NOT EXISTS (SELECT 1 FROM public.sample_companies s WHERE s.org_id = o.id AND (s.retired_at IS NOT NULL OR s.finished_at IS NULL))
  ORDER BY (o.data_mode = 'sample_company') DESC, o.name, o.slug LIMIT 500;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refuse_invitation_to_retired_sample() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sample_companies s WHERE s.org_id = NEW.org_id AND s.retired_at IS NOT NULL) THEN
    RAISE EXCEPTION 'provisioning: this sample company was reset; invite the person to the current sample company' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sample_companies s WHERE s.org_id = NEW.org_id AND s.finished_at IS NULL) THEN
    RAISE EXCEPTION 'provisioning: this sample company is still being prepared; invite the person when it is ready' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
