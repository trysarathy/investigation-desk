import { FILE_TYPE_LABELS, statusLabel } from "@/lib/clearline/upload-words";
import type { FileType } from "@/lib/clearline/mapping";

/** One row of the Uploads list, as the screen holds it (B147). */
export interface UploadCsvInput {
  id: string; entityId: string; fileType: FileType | string; originalName: string; status: string;
  counts: { rows: number; accepted: number; warning: number; rejected: number; duplicate: number };
  uploadedByName: string; confirmedByName: string | null; createdAt: string; deleteAfter: string; contentSha256: string;
}

export const UPLOADS_CSV_HEADER = [
  "uploaded_utc", "file", "type", "entity", "status", "rows", "accepted", "warnings", "rejected", "duplicates",
  "uploaded_by", "confirmed_by", "delete_after", "content_sha256", "upload_id",
] as const;

/**
 * Uploads "Export CSV" (B147): the uploads in the order given (newest first, as the screen lists them), the screen's words
 * for type and status, the four counts and the delete-after date, plus the file's SHA-256 and the upload id so a reviewer
 * can tie a file to its validation report and the audit log. The file name only, never the file's contents.
 * Cells are made safe for a spreadsheet by the caller (draftCell): a file name is chosen by a person.
 */
export function uploadsCsvRows(uploads: readonly UploadCsvInput[]): string[][] {
  return [[...UPLOADS_CSV_HEADER], ...uploads.map((u) => [
    u.createdAt, u.originalName, FILE_TYPE_LABELS[u.fileType as FileType] ?? u.fileType, u.entityId, statusLabel(u.status),
    String(u.counts.rows), String(u.counts.accepted), String(u.counts.warning), String(u.counts.rejected), String(u.counts.duplicate),
    u.uploadedByName, u.confirmedByName ?? "", u.deleteAfter.slice(0, 10), u.contentSha256, u.id,
  ])];
}
