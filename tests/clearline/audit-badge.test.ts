import { describe, expect, it } from "vitest";
import { auditBadge } from "@/lib/clearline/integrity/audit-badge";
import { verifyAuditChain, auditEventHash, ZERO_HASH, type CanonicalAuditEvent } from "@/lib/clearline/integrity/audit-chain";
import { AUDIT_CHAIN_ALG } from "@/lib/clearline/integrity/algorithms";

const ev = (i: number): CanonicalAuditEvent => ({ orgId: "00000000-0000-0000-0000-000000000001", chainIndex: i, seq: i, engineId: null, source: "server", actorUserId: "u1", action: "match", entityType: "order", entityId: `O-${i}`, summary: `event ${i}`, at: "2026-11-01T00:00:00.000000Z", chainedAt: "2026-11-01T00:00:00.000000Z", detailsText: null });

function chain(n: number) {
  let prev = ZERO_HASH;
  return Array.from({ length: n }, (_, k) => { const e = ev(k + 1); const hash = auditEventHash(prev, e); const x = { chainIndex: k + 1, prevHash: prev, hash, hashAlg: AUDIT_CHAIN_ALG, event: e }; prev = hash; return x; });
}

describe("Audit log verified (v4 §6)", () => {
  it("an intact chain reads verified, with its size", () => {
    const v = verifyAuditChain(chain(3));
    expect(v.ok).toBe(true);
    expect(auditBadge(v)).toEqual({ tone: "ok", text: "Audit log verified", detail: "3 entries hash-chained and checked just now." });
  });
  it("an edited event is detected and the badge says where, never verified", () => {
    const c = chain(4);
    c[2] = { ...c[2], event: { ...c[2].event, summary: "edited after the fact" } };
    const v = verifyAuditChain(c);
    expect(v.ok).toBe(false);
    const b = auditBadge(v);
    expect(b.tone).toBe("break");
    expect(b.text).toBe("Audit log check failed");
    expect(b.detail).toContain("entry 3: event content does not match its hash");
  });
  it("a removed entry is detected", () => {
    const c = chain(3); c.splice(1, 1);
    expect(auditBadge(verifyAuditChain(c)).tone).toBe("break");
  });
  it("counts erased links in the wording", () => {
    expect(auditBadge({ ok: true, entries: 1, erased: 1, firstBreak: null, reason: null }).detail).toBe("1 entry hash-chained and checked just now (1 erased on purpose, links kept).");
  });
});
