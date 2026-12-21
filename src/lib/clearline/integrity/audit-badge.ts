/**
 * v4 brief §6: an "Audit log verified" check in the UI. The words for the result of audit_chain_verify() (checked inside
 * the database over every event of the organisation, src/server/integrity/status.ts). Pure.
 */
export interface ChainCheck { ok: boolean; entries: number; erased: number; firstBreak: number | null; reason: string | null }

export function auditBadge(c: ChainCheck): { tone: "ok" | "break"; text: string; detail: string } {
  if (!c.ok) return { tone: "break", text: "Audit log check failed", detail: `First break at entry ${c.firstBreak ?? "?"}${c.reason ? `: ${c.reason}` : ""}. Nothing is repaired automatically; see the Evidence page.` };
  const n = c.entries.toLocaleString("en-US");
  return { tone: "ok", text: "Audit log verified", detail: `${n} ${c.entries === 1 ? "entry" : "entries"} hash-chained and checked just now${c.erased ? ` (${c.erased} erased on purpose, links kept)` : ""}.` };
}
