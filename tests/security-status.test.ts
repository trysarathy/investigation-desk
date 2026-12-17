import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOT_BUILT_YET, securityStatus, type SecurityFacts } from "@/lib/clearline/security-status";

const off: SecurityFacts = { xeroPosting: false, fieldEncryption: false, uploadEncryption: false, signingKeyId: null, auditChain: null, retentionDays: 90 };

describe("security status on the Admin page (honest)", () => {
  it("a server with nothing configured says off for every control, never on", () => {
    const lines = securityStatus(off);
    expect(lines.filter((l) => l.id !== "retention").every((l) => l.state === "off")).toBe(true);
    expect(lines.find((l) => l.id === "signing")!.detail).toContain("UNSIGNED");
    expect(lines.find((l) => l.id === "posting")!.detail).toContain("nothing is sent to Xero");
    expect(lines.find((l) => l.id === "retention")!.detail).toBe("After 90 days, with proof under Settings.");
  });

  it("each control reads its own fact", () => {
    const lines = securityStatus({ ...off, fieldEncryption: true, uploadEncryption: true, signingKeyId: "k-2026", auditChain: { ok: true, entries: 42 } });
    expect(Object.fromEntries(lines.map((l) => [l.id, l.state]))).toEqual({ posting: "off", "field-encryption": "on", "upload-encryption": "on", signing: "on", "audit-chain": "on", retention: "on" });
    expect(lines.find((l) => l.id === "signing")!.detail).toBe("On: key k-2026.");
  });

  it("posting on and a broken chain ask for attention", () => {
    const lines = securityStatus({ ...off, xeroPosting: true, auditChain: { ok: false, entries: 7 } });
    expect(lines.find((l) => l.id === "posting")!.state).toBe("attention");
    expect(lines.find((l) => l.id === "audit-chain")!.state).toBe("attention");
  });

  it("never claims end-to-end encryption or a SOC 2 report, and docs/SECURITY.md lists the same gaps", () => {
    const all = JSON.stringify(securityStatus({ ...off, fieldEncryption: true, uploadEncryption: true, signingKeyId: "k", auditChain: { ok: true, entries: 1 } }));
    expect(all).not.toMatch(/end-to-end/i);
    expect(all).not.toMatch(/SOC ?2/i);
    const doc = readFileSync("docs/SECURITY.md", "utf8");
    for (const line of NOT_BUILT_YET) expect(doc).toContain(line);
  });
});
