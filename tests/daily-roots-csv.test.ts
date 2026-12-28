import { describe, expect, it } from "vitest";
import { DAILY_ROOTS_CSV_HEADER, dailyRootsCsvRows, type DailyRootRecord } from "@/lib/clearline/integrity/daily-roots-csv";
import { base64 } from "@/lib/clearline/integrity/bytes";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";

const sig = new Uint8Array(64).fill(0xfb); // base64 "+/v7…": starts like a formula
const base: DailyRootRecord = { day: "2026-12-27", root: "a".repeat(64), leafCount: 12, treeAlg: "merkle-sha256-rfc6962-v1", leafAlg: "clearline-leaf-v1",
  statement: '{"day":"2026-12-27","root":"aaa"}', signature: base64(sig), sigAlg: "ed25519", keyId: "clk-1", computedBy: "job", computedAt: "2026-12-28T00:05:00.000Z" };

describe("B261: Evidence > Tamper-evident records Export CSV", () => {
  it("one row per root in the given order, with the page's words and the full root and statement", () => {
    const [head, ...rows] = dailyRootsCsvRows([base, { ...base, day: "2026-12-28", computedBy: "on_demand", signature: null, sigAlg: null, keyId: "unsigned" }]);
    expect(head).toEqual([...DAILY_ROOTS_CSV_HEADER]);
    expect(rows[0].slice(0, 6)).toEqual(["2026-12-27", "12", "a".repeat(64), "Signed", "clk-1", "ed25519"]);
    expect(rows[0].slice(7)).toEqual(["Sealed after the day", "2026-12-28T00:05:00.000Z", "merkle-sha256-rfc6962-v1", "clearline-leaf-v1", base.statement]);
    expect(rows[1].slice(3, 8)).toEqual(["UNSIGNED", "unsigned", "", "", "So far that day"]);
  });
  it("the signature is hex of the stored bytes, so the formula guard can never change it", () => {
    expect(base.signature!.startsWith("+")).toBe(true);
    const hex = dailyRootsCsvRows([base])[1][6];
    expect(hex).toBe("fb".repeat(64));
    expect(draftCell(hex)).toBe(hex);
  });
  it("no roots is the header only", () => {
    expect(dailyRootsCsvRows([])).toEqual([[...DAILY_ROOTS_CSV_HEADER]]);
  });
});
