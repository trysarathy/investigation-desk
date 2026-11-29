-- v1/ledger-grade part 1: standard bank files. ADDITIVE ONLY.
--  1. MT942 (SWIFT interim transaction report) joins MT940, camt.053, camt.054 and BAI2 as a structured statement
--     format: only the list of accepted file formats widens (the same widening 0070 made for camt.054 and BAI2); every
--     existing row satisfies the new list, and no rule loosens.
--  2. Two nullable columns on bank_lines carry what a structured statement names for reference-first matching: the
--     payer's end-to-end id (camt Refs/EndToEndId, MT940/MT942 :86: EREF) and the structured remittance reference (camt
--     RmtInf/Strd/CdtrRefInf/Ref, MT940/MT942 :86: /REMI/STRD/, /RFRF/ or KREF+). Existing rows keep NULL. They add
--     evidence for matching only: the amount must still agree, and a file-imported line stays 'file_import'
--     (imported, not bank-authenticated). bank_lines keeps its immutability trigger, RLS policies and table grants,
--     which cover the new columns.
ALTER TABLE "uploads" DROP CONSTRAINT "uploads_format_chk";
--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_format_chk" CHECK ("uploads"."file_format" in ('csv','tsv','xlsx','json','mt940','mt942','camt053','camt054','bai2'));
--> statement-breakpoint
ALTER TABLE "bank_lines" ADD COLUMN "end_to_end_id" text;
--> statement-breakpoint
ALTER TABLE "bank_lines" ADD COLUMN "remittance_ref" text;
--> statement-breakpoint
ALTER TABLE "bank_lines" ADD CONSTRAINT "bank_lines_end_to_end_chk" CHECK ("bank_lines"."end_to_end_id" is null or length("bank_lines"."end_to_end_id") between 1 and 500);
--> statement-breakpoint
ALTER TABLE "bank_lines" ADD CONSTRAINT "bank_lines_remittance_ref_chk" CHECK ("bank_lines"."remittance_ref" is null or length("bank_lines"."remittance_ref") between 1 and 500);
