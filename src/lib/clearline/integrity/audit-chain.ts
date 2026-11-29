/**
 * The audit log's hash chain (drizzle/0092_audit_hash_chain.sql), reproduced byte for byte:
 *   hash = SHA-256(prev_hash bytes || canonical event bytes), per organisation, chain_index 1, 2, 3 …
 *   canonical = utf8("clearline-audit-event-v1") || F(org_id) || F(chain_index) || F(seq) || F(engine_id) || F(source)
 *     || F(actor_user_id) || F(action) || F(entity_type) || F(entity_id) || F(summary) || F(at) || F(chained_at) || F(details)
 * with F the field encoding (bytes.ts), timestamps as UTC "YYYY-MM-DDTHH:MM:SS.ffffffZ" and details as PostgreSQL's
 * jsonb text (details::text, read from the database as text: JSON.stringify would not give the same bytes).
 * Events written before 0092 are chained with chained_at = null (their links live in audit_chain_legacy).
 */
import { AUDIT_CHAIN_ALG } from "./algorithms";
import { concat, field, fromHex, sha256, toHex, utf8 } from "./bytes";

export interface CanonicalAuditEvent {
  orgId: string; chainIndex: number | string; seq: number | string; engineId: string | null; source: string; actorUserId: string | null;
  action: string; entityType: string | null; entityId: string | null; summary: string;
  /** UTC with microseconds, as audit_chain_ts() writes it. */
  at: string; chainedAt: string | null;
  /** details::text, or null when the column is NULL. */
  detailsText: string | null;
}

export const ZERO_HASH = "0".repeat(64);

/** A JavaScript Date (millisecond precision) in the chain's timestamp form. */
export const chainTimestamp = (d: Date): string => d.toISOString().replace(/\.(\d{3})Z$/, ".$1000Z");

export function canonicalAuditEventBytes(e: CanonicalAuditEvent): Uint8Array {
  return concat(utf8("clearline-audit-event-v1"), field(e.orgId.toLowerCase()), field(String(e.chainIndex)), field(String(e.seq)), field(e.engineId),
    field(e.source), field(e.actorUserId), field(e.action), field(e.entityType), field(e.entityId), field(e.summary), field(e.at), field(e.chainedAt), field(e.detailsText));
}

export function auditEventHash(prevHash: string, e: CanonicalAuditEvent, alg: string = AUDIT_CHAIN_ALG): string {
  if (alg !== AUDIT_CHAIN_ALG) throw new Error(`unsupported audit chain algorithm: ${alg}`);
  return toHex(sha256(concat(fromHex(prevHash), canonicalAuditEventBytes(e))));
}

/** One chain entry: an event with its content, or the links of an event deleted on purpose (retention, erasure). */
export type ChainEntry =
  | { chainIndex: number; prevHash: string; hash: string; hashAlg: string; event: CanonicalAuditEvent }
  | { chainIndex: number; prevHash: string; hash: string; hashAlg: string; event: null; erased: string };

export interface ChainVerification {
  ok: boolean; entries: number; withContent: number; erased: number; unchained: number;
  firstBreak: number | null; reason: string | null; headHash: string | null;
}

/**
 * Check one organisation's chain: consecutive indexes from 1, every link equal to the previous entry's hash, every
 * event's content equal to its hash. Same rules as audit_chain_verify() in the database. `unchained` counts events
 * that carry no link at all (inserted with the trigger off), which is itself a break.
 */
export function verifyAuditChain(entries: readonly ChainEntry[], unchained = 0): ChainVerification {
  const sorted = [...entries].sort((a, b) => a.chainIndex - b.chainIndex || (a.event ? 0 : 1) - (b.event ? 0 : 1));
  let last = 0, lastHash = ZERO_HASH, n = 0, c = 0, er = 0;
  let brk: number | null = null, why: string | null = null;
  const fail = (i: number, r: string) => { if (brk === null) { brk = i; why = r; } };
  for (const x of sorted) {
    if (x.chainIndex === last && last > 0) { if (x.hash !== lastHash) fail(x.chainIndex, "two different entries for one index"); continue; }
    n++;
    if (x.chainIndex !== last + 1) fail(last + 1, "missing entry");
    if (x.prevHash !== lastHash) fail(x.chainIndex, "link to the previous entry does not match");
    if (x.event) {
      c++;
      let calc: string | null = null;
      try { calc = auditEventHash(x.prevHash, x.event, x.hashAlg); } catch { fail(x.chainIndex, `unsupported algorithm ${x.hashAlg}`); }
      if (calc !== null && calc !== x.hash) fail(x.chainIndex, "event content does not match its hash");
    } else er++;
    last = x.chainIndex; lastHash = x.hash;
  }
  if (unchained > 0) fail(last + 1, "event(s) inserted without a chain link");
  return { ok: brk === null, entries: n, withContent: c, erased: er, unchained, firstBreak: brk, reason: why, headHash: n ? lastHash : null };
}
