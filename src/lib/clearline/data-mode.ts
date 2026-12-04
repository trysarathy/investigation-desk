/**
 * rc7: every organisation holds either SAMPLE data (seeded, fictional) or LIVE data (the merchant's own uploads),
 * never both. The UI picks its data label from the organisation's mode, never from where a row came from.
 *
 * Demo build (migration 0031): a third mode, DEMO. A demo organisation holds fictional data only (the seeded demo
 * world, `npm run demo`), but goes through the same pipeline as a live one: uploads, confirmations and chain
 * verification. Its label is "Demo · fictional data" on every screen; it is never "Your data" and never the sample
 * label. Recorded chain data for it is honoured only in a demo build (src/server/demo-build.ts).
 */
import { TEST_MODE_LABEL } from "./merchant/types";
import { SAMPLE_COMPANY_LABEL } from "./sample/labels";

/**
 * v1/email-access (migration 0095): a fourth mode, SAMPLE_COMPANY ("Sample · fictional data"): the fictional sample
 * company a platform operator creates inside the live app (src/server/sample-company). It holds fictional data only,
 * built through the normal services; its chain facts come from the sample chain source (never a real chain), it takes
 * no uploads, ledger or provider connection, and it is never "Your data", never in daily roots, never signed.
 */
export const DATA_MODES = ["sample", "live", "demo", "sample_company"] as const;
export type DataMode = (typeof DATA_MODES)[number];
export const LIVE_DATA_LABEL = "Your data" as const;
export const DEMO_DATA_LABEL = "Demo · fictional data" as const;
export { SAMPLE_COMPANY_LABEL };
export type DataLabel = typeof TEST_MODE_LABEL | typeof LIVE_DATA_LABEL | typeof DEMO_DATA_LABEL | typeof SAMPLE_COMPANY_LABEL;

/**
 * "Test mode · illustrative data" for sample organisations; "Your data" for live ones; "Demo · fictional data" for demo
 * ones; "Sample · fictional data" for a sample company.
 */
export function dataLabel(mode: DataMode): DataLabel {
  return mode === "live" ? LIVE_DATA_LABEL : mode === "demo" ? DEMO_DATA_LABEL : mode === "sample_company" ? SAMPLE_COMPANY_LABEL : TEST_MODE_LABEL;
}
export const isDataMode = (v: unknown): v is DataMode => v === "sample" || v === "live" || v === "demo" || v === "sample_company";
/** A sample company (data mode 'sample_company'): fictional, built from the sample pack, verified against sample chain data only. */
export const isSampleCompanyMode = (mode: string | null | undefined): boolean => mode === "sample_company";

/**
 * Organisations whose data comes through the upload pipeline (and so is verified against chain data before a run):
 * live ones, and demo ones. Sample organisations keep their seeded facts. A sample company takes no uploads (its data
 * comes from the sample pack); its runs verify against sample chain data (src/server/sample-company/chain.ts).
 */
export const usesUploadPipeline = (mode: DataMode): boolean => mode === "live" || mode === "demo" || mode === "sample_company";
/** The same question asked of a label (read models that carry only the label). */
export const labelUsesUploadPipeline = (label: DataLabel): boolean => label === LIVE_DATA_LABEL || label === DEMO_DATA_LABEL || label === SAMPLE_COMPANY_LABEL;
