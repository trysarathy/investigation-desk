import { describe, expect, it } from "vitest";
import { NOT_IN_RESULT_DIGEST, RESULT_DIGEST_ALG, resultDigest } from "../src/lib/clearline/exports/result-digest";

const pack = () => [
  { name: "certificate.json", data: '{"closed":false}\n' },
  { name: "payments.csv", data: "order_id,counts_as\r\nA,matched by system\r\n" },
  { name: "journal-proposals.csv", data: new Uint8Array([1, 2, 3]) },
  { name: "evidence-pack.json", data: '{"auditTrail":[1]}' },
  { name: "integrity.json", data: '{"generatedAt":"2026-12-18T00:00:00Z"}' },
];

describe("resultDigest (WOW 5: a re-run reproduces the same hash)", () => {
  it("is the same for the same results, whatever the file order", () => {
    const a = resultDigest(pack());
    const b = resultDigest([...pack()].reverse());
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(b.sha256).toBe(a.sha256);
    expect(a.alg).toBe(RESULT_DIGEST_ALG);
    expect(a.files.map((f) => f.name)).toEqual(["certificate.json", "journal-proposals.csv", "payments.csv"]);
  });

  it("ignores files that change on every export by design, and says why", () => {
    const a = resultDigest(pack());
    const later = pack().map((f) => (f.name === "evidence-pack.json" ? { ...f, data: '{"auditTrail":[1,2]}' } : f.name === "integrity.json" ? { ...f, data: '{"generatedAt":"2026-12-19T00:00:00Z"}' } : f));
    expect(resultDigest(later).sha256).toBe(a.sha256);
    expect(a.excluded).toEqual([
      { name: "evidence-pack.json", why: NOT_IN_RESULT_DIGEST["evidence-pack.json"] },
      { name: "integrity.json", why: NOT_IN_RESULT_DIGEST["integrity.json"] },
    ]);
  });

  it("changes when any result changes by one byte, or a result file is added or removed", () => {
    const a = resultDigest(pack()).sha256;
    const changed = pack().map((f) => (f.name === "payments.csv" ? { ...f, data: "order_id,counts_as\r\nA,decided by a person\r\n" } : f));
    expect(resultDigest(changed).sha256).not.toBe(a);
    expect(resultDigest(pack().filter((f) => f.name !== "certificate.json")).sha256).not.toBe(a);
    expect(resultDigest([...pack(), { name: "bridges.csv", data: "" }]).sha256).not.toBe(a);
  });

  it("hashes bytes and the same text identically, and refuses a duplicate name", () => {
    const text = resultDigest([{ name: "x.csv", data: "a,b\r\n" }]).sha256;
    expect(resultDigest([{ name: "x.csv", data: new TextEncoder().encode("a,b\r\n") }]).sha256).toBe(text);
    expect(() => resultDigest([{ name: "x.csv", data: "1" }, { name: "x.csv", data: "2" }])).toThrow(/duplicate/);
  });
});
