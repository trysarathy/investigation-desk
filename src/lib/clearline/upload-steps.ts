/**
 * The uploads page as a guided checklist: the five files a month needs, in the order they are best brought in, and
 * where one entity stands on each. Pure display logic over the uploads list (importable from browser code); it never
 * changes how an upload is processed.
 */
import type { FileType } from "./mapping";

export interface UploadStep { n: number; fileType: FileType; title: string; what: string; action: string }

/** The required order. "Ledger invoices" is a separate, optional month-end comparison file and is not a step. */
export const UPLOAD_STEPS: readonly UploadStep[] = [
  { n: 1, fileType: "orders_invoices", title: "Orders (invoices)", what: "Your own orders or invoices: what each customer owes.", action: "Upload orders" },
  { n: 2, fileType: "provider_export", title: "Provider export", what: "Your payment provider's list of payments.", action: "Upload provider export" },
  { n: 3, fileType: "settlement_report", title: "Settlement report", what: "What the provider paid out, per batch.", action: "Upload settlement report" },
  { n: 4, fileType: "settlement_payments", title: "Settlement lines", what: "The settlement again, one row per payment.", action: "Upload settlement lines" },
  { n: 5, fileType: "bank_statement", title: "Bank statement", what: "Your bank account's statement, to see the payouts arrive.", action: "Upload bank statement" },
];

/** What the checklist needs of an upload (from the uploads list; no file contents). */
export interface StepUpload {
  id: string; entityId: string; fileType: string; status: string; originalName: string; rows: number; createdAt: string;
  /** When it was brought into reconciliation (status "normalised"). */
  broughtInAt: string | null;
  /** The reason the person gave when they declined it (status "rejected"). */
  declineReason: string | null;
}

/** Brought in: the only status that counts as done. */
export const DONE_STATUSES: readonly string[] = ["normalised"];
/** Uploaded but not yet brought in: someone still has to map, validate, confirm or bring it in. */
export const IN_PROGRESS_STATUSES: readonly string[] = ["stored", "mapped", "validated", "confirmed"];

export interface StepView {
  step: UploadStep;
  /** done: brought in; next: the first step that is not done; todo: a later step that is not done. */
  state: "done" | "next" | "todo";
  /** The most recent upload of this type that was brought in. */
  broughtIn: StepUpload | null;
  /** The latest upload of this type, when it is still on its way in. */
  inProgress: StepUpload | null;
  /** The latest upload of this type, when it was declined. */
  declined: StepUpload | null;
}

const at = (u: StepUpload) => u.createdAt;

/** Where one entity stands on each step, in the required order. */
export function uploadSteps(uploads: readonly StepUpload[], entityId: string): StepView[] {
  let nextGiven = false;
  return UPLOAD_STEPS.map((step) => {
    const mine = uploads.filter((u) => u.entityId === entityId && u.fileType === step.fileType && u.status !== "deleted").sort((a, b) => at(a).localeCompare(at(b)));
    const latest = mine.at(-1) ?? null;
    const broughtIn = mine.filter((u) => DONE_STATUSES.includes(u.status)).at(-1) ?? null;
    let state: StepView["state"] = "done";
    if (!broughtIn) { state = nextGiven ? "todo" : "next"; nextGiven = true; }
    return {
      step, state, broughtIn,
      inProgress: latest && IN_PROGRESS_STATUSES.includes(latest.status) ? latest : null,
      declined: latest?.status === "rejected" ? latest : null,
    };
  });
}

/** "Brought in · orders.csv · 120 rows · 2026-11-30" */
export function broughtInLine(u: StepUpload): string {
  return `Brought in · ${u.originalName} · ${u.rows.toLocaleString("en-GB")} ${u.rows === 1 ? "row" : "rows"} · ${(u.broughtInAt ?? u.createdAt).slice(0, 10)}`;
}

/** The plain-English problem with the latest upload of a step, or null. */
export function declinedLine(u: StepUpload): string {
  const why = u.declineReason?.trim();
  return `Your latest file, ${u.originalName}, was declined${why ? `: ${why}` : "."}${why && !/[.!?]$/.test(why) ? "." : ""} Upload a corrected file.`;
}
