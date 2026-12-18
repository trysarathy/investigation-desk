/**
 * WOW 1 step "drop an invoices CSV": read the file in the browser, propose which column is which (the same
 * `suggestMapping` the upload page uses, file type `orders_invoices`, the engine's invoice input) and say in one
 * sentence how many invoices were found, or what is missing. A proposal only: nothing is saved or confirmed here.
 */
// CSV-only modules, not the ingest barrel: that also pulls the XLSX reader (node:zlib), which cannot run in a browser.
import { splitRecords } from "../ingest/csv";
import { IngestError } from "../ingest/errors";
import { decodeText, detectDelimiter, detectHeaderRow } from "../ingest/sniff";
import { suggestMapping } from "../mapping/suggest";

/** Rows read in the browser for the check; the upload page reads and limits the whole file. */
const MAX_ROWS = 200_000;

export interface InvoicesCsvCheck {
  ok: boolean;
  /** Data rows read (excluding the header and any title rows). */
  invoices: number;
  /** Proposed column for each field that found one, in catalogue order. */
  columns: { field: string; label: string; header: string }[];
  /** Labels of the fields the engine needs and no column was found for. */
  missing: string[];
  message: string;
}

const fmt = (n: number) => n.toLocaleString("en-GB");

export function checkInvoicesCsv(bytes: Uint8Array): InvoicesCsvCheck {
  let headers: string[], rows: number;
  try {
    if (bytes.length === 0) throw new IngestError("file_empty", "The file is empty.");
    const { text } = decodeText(bytes);
    const { records } = splitRecords(text, detectDelimiter(text.slice(0, 65_536)) ?? ",", MAX_ROWS);
    const grid = records.map((r) => r.cells).filter((c) => c.some((x) => x.trim() !== ""));
    if (grid.length === 0) throw new IngestError("file_empty", "The file is empty.");
    const h = detectHeaderRow(grid);
    headers = grid[h].map((x) => x.trim()); rows = grid.length - h - 1;
  } catch (e) {
    const why = e instanceof IngestError ? e.message : "The file could not be read as a CSV.";
    return { ok: false, invoices: 0, columns: [], missing: [], message: `${why} Export the invoices again as CSV and try once more.` };
  }
  const s = suggestMapping(headers, "orders_invoices");
  const columns = s.fields.filter((f) => s.proposal[f.field]).map((f) => ({ field: f.field, label: f.label, header: s.proposal[f.field].header }));
  const has = (k: string) => !!s.proposal[k];
  const missing = s.fields.filter((f) => f.required && !has(f.field)).map((f) => f.label);
  // An invoice is priced in fiat or in a token (catalogue note): it needs one of the two.
  if (!has("invoice_amount") && !has("price_token_amount")) missing.push("Invoice amount");
  if (rows === 0) return { ok: false, invoices: 0, columns, missing, message: "The file has a header row but no invoices under it." };
  if (missing.length) {
    return { ok: false, invoices: rows, columns, missing, message: `Found ${fmt(rows)} ${rows === 1 ? "row" : "rows"}, but no column for ${missing.join(" or ").toLowerCase()}. Add it to the export, or map it on the upload page.` };
  }
  return { ok: true, invoices: rows, columns, missing, message: `Found ${fmt(rows)} ${rows === 1 ? "invoice" : "invoices"}. Columns proposed below; you confirm them before anything runs.` };
}
