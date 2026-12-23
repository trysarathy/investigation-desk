import { fieldOf, type FileType } from "@/lib/clearline/mapping";
import { reasonText } from "@/lib/clearline/upload-words";

/** v4 M3b (B153): an upload's validation report as CSV. Row numbers, statuses and reasons only: never a cell value. */
export const UPLOAD_REPORT_CSV_HEADER = ["row_in_file", "status", "reasons"] as const;

/** The screen's words for each row status (src/app/control/merchant/uploads/[id]/page.tsx ROW_STATUS). */
export const REPORT_STATUS_WORDS: Record<string, string> = {
  accepted: "Accepted", warning: "Accepted with a warning", rejected: "Rejected", duplicate: "Duplicate (already imported)",
};
export const DUPLICATE_WORDS = "The same row is already in another upload of this entity and file type; it is not imported twice.";

export type ReportCsvRow = { rowNumber: number; status: string; reasonCodes: unknown };
type Code = { field?: string; code: string; level: string };

/** One line per report row, in the order given (the report's: row number), each reason as the screen words it. */
export function uploadReportCsvRows(fileType: FileType | string, rows: readonly ReportCsvRow[]): string[][] {
  const label = (f: string) => fieldOf(fileType as FileType, f)?.label ?? f.replace(/_/g, " ");
  return [[...UPLOAD_REPORT_CSV_HEADER], ...rows.map((r) => {
    const codes = (Array.isArray(r.reasonCodes) ? r.reasonCodes : []) as Code[];
    const reasons = r.status === "duplicate" ? DUPLICATE_WORDS
      : codes.map((c) => `${c.level === "warning" ? "Warning" : "Error"}: ${c.field ? `${label(c.field)} ` : ""}${reasonText(c.code)}.`).join(" ");
    return [String(r.rowNumber), REPORT_STATUS_WORDS[r.status] ?? r.status, reasons];
  })];
}
