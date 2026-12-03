-- v1/email-access: a fourth organisation data mode, 'sample_company' ("Sample · fictional data"): the fictional sample
-- company a platform operator creates from /control/platform, so invited people can explore Clearline inside the live
-- app. It holds fictional data only, is isolated like every organisation (forced RLS on org_id), and is never counted
-- as 'live' (exports, daily roots and the platform's live list key on 'live'). Additive: the check only widens; every
-- existing row already satisfies it. Nothing else changes here.
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_data_mode_chk";
--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_data_mode_chk" CHECK ("organizations"."data_mode" in ('sample','live','demo','sample_company'));
