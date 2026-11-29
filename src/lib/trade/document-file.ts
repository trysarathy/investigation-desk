/**
 * What a trade document file is (decided from its content, never its name) and, for a structured trade-document
 * file (JSON {"clearlineTradeDocument": "v1", "type", "fields"}), its key fields. Any other accepted file (PDF, PNG,
 * JPEG, plain text) is kept as the document itself; its key fields are entered by the person.
 */
import { DOCUMENT_FIELDS, DOCUMENT_TYPES, type DocFields, type DocumentType } from "./types";

export const TRADE_MAX_FILE_BYTES = 10 * 1024 * 1024;
export type TradeMediaType = "application/pdf" | "image/png" | "image/jpeg" | "application/json" | "text/plain";

export function sniffTradeFile(bytes: Uint8Array): TradeMediaType | null {
  const head = (n: number) => Array.from(bytes.subarray(0, n));
  if (bytes.byteLength >= 5 && String.fromCharCode(...head(5)) === "%PDF-") return "application/pdf";
  if (bytes.byteLength >= 8 && head(8).join(",") === "137,80,78,71,13,10,26,10") return "image/png";
  if (bytes.byteLength >= 3 && head(3).join(",") === "255,216,255") return "image/jpeg";
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
  if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) return null;
  const t = text.replace(/^﻿/, "").trim();
  if (t.startsWith("{") || t.startsWith("[")) { try { JSON.parse(t); return "application/json"; } catch { return "text/plain"; } }
  return "text/plain";
}

export class TradeDocumentError extends Error {}

/** The key fields a structured trade-document file holds (null when the file is not one). Refuses a wrong type. */
export function structuredFields(bytes: Uint8Array, expected: DocumentType): DocFields | null {
  let j: unknown;
  try { j = JSON.parse(new TextDecoder().decode(bytes).replace(/^﻿/, "")); } catch { return null; }
  if (!j || typeof j !== "object" || (j as Record<string, unknown>).clearlineTradeDocument !== "v1") return null;
  const o = j as { type?: unknown; fields?: unknown };
  if (typeof o.type !== "string" || !(DOCUMENT_TYPES as readonly string[]).includes(o.type)) throw new TradeDocumentError("The file names no known trade document type.");
  if (o.type !== expected) throw new TradeDocumentError(`This file is a ${o.type.replace(/_/g, " ")}, not a ${expected.replace(/_/g, " ")}.`);
  if (!o.fields || typeof o.fields !== "object" || Array.isArray(o.fields)) throw new TradeDocumentError("The file has no key fields.");
  return cleanFields(expected, o.fields as Record<string, unknown>);
}

/** Only the known fields of the type, as trimmed strings of at most 2,000 characters; unknown keys are dropped. */
export function cleanFields(type: DocumentType, raw: Record<string, unknown>): DocFields {
  const out: DocFields = {};
  for (const spec of DOCUMENT_FIELDS[type]) {
    const v = raw[spec.key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") throw new TradeDocumentError(`${spec.label} must be text.`);
    const s = String(v).trim();
    if (!s) continue;
    if (s.length > 2000) throw new TradeDocumentError(`${spec.label} is longer than 2,000 characters.`);
    if (spec.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new TradeDocumentError(`${spec.label} must be a date (yyyy-mm-dd).`);
    if (spec.kind === "currency" && !/^[A-Za-z]{3}$/.test(s)) throw new TradeDocumentError(`${spec.label} must be a three-letter currency code.`);
    out[spec.key] = spec.kind === "currency" ? s.toUpperCase() : s;
  }
  for (const spec of DOCUMENT_FIELDS[type]) if (spec.required && !out[spec.key]) throw new TradeDocumentError(`${spec.label} is required for a ${type.replace(/_/g, " ")}.`);
  return out;
}
