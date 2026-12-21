-- v4 M2 (B108): each entity's exception age targets, in days, kept with its matching policy so the same Admin-only,
-- one-revision-at-a-time rule (check_policy_change, 0009) and the same audit entry cover them. Defaults are the
-- values fixed in code until now (B71): underpayments 3 and unidentified payments 5 from the approved design, 3 for
-- every other type, so nothing changes for an existing organisation until an Admin saves new targets. Not an
-- engine input: the matching engine never reads these columns.
ALTER TABLE "merchant_policy" ADD COLUMN "age_target_underpayment_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_policy" ADD COLUMN "age_target_unidentified_days" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_policy" ADD COLUMN "age_target_other_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_policy" ADD CONSTRAINT "merchant_policy_age_targets_chk" CHECK ("merchant_policy"."age_target_underpayment_days" between 1 and 90 AND "merchant_policy"."age_target_unidentified_days" between 1 and 90 AND "merchant_policy"."age_target_other_days" between 1 and 90);
