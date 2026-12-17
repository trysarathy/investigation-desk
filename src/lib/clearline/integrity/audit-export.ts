/**
 * Platform plan E2: the audit-log export file (CSV or JSON) for a date range. Every event in the range, with its
 * chain links, and two checks written into the file:
 *  - the whole organisation's chain, checked inside the database (audit_chain_verify: every event, from the first);
 *  - the rows in this file: each event's content against its own hash, and each link against the row before it.
 * So a reader can rely on the file without a login, and recompute every hash from the file alone
 * (src/lib/clearline/integrity/audit-chain.ts).
 */
import { csvCell } from "@/lib/csv/cell";
import { auditEventHash, type CanonicalAuditEvent } from "./audit-chain";

export interface AuditExportRow {
  seq: string; at: string; actorUserId: string | null; source: string; action: string; entityType: string | null; entityId: string | null;
  summary: string; detailsText: string | null;
  /** null for an event without a chain link (it is then counted as a break). */
  chain: { index: string; prevHash: string; hash: string; hashAlg: string; event: CanonicalAuditEvent } | null;
}
export interface ChainResult { ok: boolean; entries: number; erased: number; firstBreak: number | null; reason: string | null; headHash: string | null }
export interface RangeCheck { ok: boolean; rows: number; contentMismatches: number; linkBreaks: number; unchained: number; firstProblemSeq: string | null }
export interface AuditExportMeta { organisation: string; from: string; to: string; generatedAt: string; generatedBy: string }

/** Every row's content against its hash, and every link against the previous row's hash where indexes follow on. */
export function checkRange(rows: readonly AuditExportRow[]): RangeCheck {
  let content = 0, links = 0, unchained = 0, first: string | null = null;
  const flag = (seq: string) => { first ??= seq; };
  const chained = rows.filter((r) => r.chain).sort((a, b) => Number(a.chain!.index) - Number(b.chain!.index));
  for (const r of rows) if (!r.chain) { unchained++; flag(r.seq); }
  chained.forEach((r, i) => {
    const c = r.chain!;
    let calc: string | null = null;
    try { calc = auditEventHash(c.prevHash, c.event, c.hashAlg); } catch { /* unsupported algorithm: a mismatch */ }
    if (calc !== c.hash) { content++; flag(r.seq); }
    const prev = chained[i - 1]?.chain;
    if (prev && Number(prev.index) + 1 === Number(c.index) && prev.hash !== c.prevHash) { links++; flag(r.seq); }
  });
  return { ok: content === 0 && links === 0 && unchained === 0, rows: rows.length, contentMismatches: content, linkBreaks: links, unchained, firstProblemSeq: first };
}

const COLUMNS = ["seq", "at_utc", "actor_user_id", "source", "action", "entity_type", "entity_id", "summary", "details", "chain_index", "prev_hash", "hash", "hash_alg"] as const;

export function auditExportJson(meta: AuditExportMeta, chain: ChainResult, range: RangeCheck, rows: readonly AuditExportRow[]): string {
  return JSON.stringify({
    type: "clearline.audit-export", v: 1, ...meta, timezone: "UTC",
    chainCheck: { scope: "the organisation's whole audit chain, checked in the database", ...chain },
    rangeCheck: { scope: "the rows in this file", ...range },
    events: rows.map((r) => ({ seq: r.seq, at: r.at, actorUserId: r.actorUserId, source: r.source, action: r.action, entityType: r.entityType, entityId: r.entityId,
      summary: r.summary, details: r.detailsText, chain: r.chain ? { index: r.chain.index, prevHash: r.chain.prevHash, hash: r.chain.hash, hashAlg: r.chain.hashAlg, chainedAt: r.chain.event.chainedAt } : null })),
  }, null, 2) + "\n";
}

/** CSV: "#" lines first (what the file is and both checks), then a header and one row per event. */
export function auditExportCsv(meta: AuditExportMeta, chain: ChainResult, range: RangeCheck, rows: readonly AuditExportRow[]): string {
  const yes = (b: boolean) => (b ? "PASSED" : "FAILED");
  const lines = [
    `# Clearline audit log export · organisation ${meta.organisation} · ${meta.from} to ${meta.to} (UTC days) · generated ${meta.generatedAt} by ${meta.generatedBy}`,
    `# Whole chain check (database): ${yes(chain.ok)} · ${chain.entries} entries · ${chain.erased} erased on purpose · head ${chain.headHash ?? "none"}${chain.ok ? "" : ` · first break at index ${chain.firstBreak}: ${chain.reason}`}`,
    `# Rows in this file: ${yes(range.ok)} · ${range.rows} rows · ${range.contentMismatches} content mismatches · ${range.linkBreaks} link breaks · ${range.unchained} without a link${range.firstProblemSeq ? ` · first problem at seq ${range.firstProblemSeq}` : ""}`,
    COLUMNS.join(","),
    ...rows.map((r) => [r.seq, r.at, r.actorUserId, r.source, r.action, r.entityType, r.entityId, r.summary, r.detailsText, r.chain?.index, r.chain?.prevHash, r.chain?.hash, r.chain?.hashAlg].map((v) => csvCell(v)).join(",")),
  ];
  return lines.join("\r\n") + "\r\n";
}
