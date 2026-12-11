/** Platform plan E2: the audit export file's own checks and formats (no database). Fictional events. */
import { describe, expect, it } from "vitest";
import { auditEventHash, ZERO_HASH, type CanonicalAuditEvent } from "@/lib/clearline/integrity/audit-chain";
import { auditExportCsv, auditExportJson, checkRange, type AuditExportRow } from "@/lib/clearline/integrity/audit-export";

const ORG = "00000000-0000-4000-8000-000000000001";
function chainOf(n: number, start = 1, prev = ZERO_HASH): AuditExportRow[] {
  const out: AuditExportRow[] = [];
  for (let i = start; i < start + n; i++) {
    const summary = i === start ? "=HYPERLINK(\"http://example.invalid\")" : `Fictional event ${i}`;
    const event: CanonicalAuditEvent = { orgId: ORG, chainIndex: String(i), seq: String(100 + i), engineId: null, source: "server", actorUserId: "usr_fictional",
      action: "fictional_action", entityType: null, entityId: null, summary, at: `2026-11-0${i}T10:00:00.000000Z`, chainedAt: `2026-11-0${i}T10:00:00.000000Z`, detailsText: `{"n": ${i}}` };
    const hash = auditEventHash(prev, event);
    out.push({ seq: event.seq as string, at: event.at, actorUserId: event.actorUserId, source: event.source, action: event.action, entityType: null, entityId: null, summary, detailsText: event.detailsText,
      chain: { index: String(i), prevHash: prev, hash, hashAlg: "audit-chain-sha256-v1", event } });
    prev = hash;
  }
  return out;
}
const meta = { organisation: "fictional-org", from: "2026-11-01", to: "2026-11-30", generatedAt: "2026-12-07T00:00:00.000Z", generatedBy: "usr_admin" };
const chainOk = { ok: true, entries: 4, erased: 0, firstBreak: null, reason: null, headHash: "ab".repeat(32) };

describe("audit export", () => {
  it("checks every row's content and link; a range that starts mid-chain is fine", () => {
    expect(checkRange(chainOf(4))).toMatchObject({ ok: true, rows: 4, contentMismatches: 0, linkBreaks: 0 });
    expect(checkRange(chainOf(4).slice(2))).toMatchObject({ ok: true, rows: 2 });
  });

  it("an edited summary, a broken link or an event without a link fails the file's check and names the row", () => {
    const edited = chainOf(4); edited[1].chain!.event.summary = "edited"; edited[1].summary = "edited";
    expect(checkRange(edited)).toMatchObject({ ok: false, contentMismatches: 1, firstProblemSeq: "102" });
    const relinked = chainOf(4); relinked[2].chain!.prevHash = "f".repeat(64);
    expect(checkRange(relinked)).toMatchObject({ ok: false, linkBreaks: 1 });
    const loose = chainOf(2); loose.push({ ...loose[1], seq: "999", chain: null });
    expect(checkRange(loose)).toMatchObject({ ok: false, unchained: 1, firstProblemSeq: "999" });
  });

  it("CSV: both checks first, then every row; a formula in a summary is neutralised", () => {
    const rows = chainOf(3);
    const csv = auditExportCsv(meta, chainOk, checkRange(rows), rows);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[1]).toContain("Whole chain check (database): PASSED");
    expect(lines[2]).toContain("Rows in this file: PASSED · 3 rows");
    expect(lines[3]).toBe("seq,at_utc,actor_user_id,source,action,entity_type,entity_id,summary,details,chain_index,prev_hash,hash,hash_alg");
    expect(lines).toHaveLength(4 + 3);
    expect(lines[4]).toContain(`"'=HYPERLINK(""http://example.invalid"")"`);
    expect(auditExportCsv(meta, { ...chainOk, ok: false, firstBreak: 2, reason: "missing entry" }, checkRange(rows), rows)).toContain("FAILED · 4 entries · 0 erased on purpose · head " + "ab".repeat(32) + " · first break at index 2: missing entry");
  });

  it("JSON: every event with its links, so each hash can be recomputed from the file alone", () => {
    const rows = chainOf(3);
    const j = JSON.parse(auditExportJson(meta, chainOk, checkRange(rows), rows));
    expect(j).toMatchObject({ type: "clearline.audit-export", timezone: "UTC", chainCheck: { ok: true }, rangeCheck: { ok: true, rows: 3 } });
    expect(j.events.map((e: { chain: { hash: string } }) => e.chain.hash)).toEqual(rows.map((r) => r.chain!.hash));
  });
});
