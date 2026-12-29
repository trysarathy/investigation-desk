import { describe, expect, it } from "vitest";
import { ageTargetsLine, ageTargetsOf, filterQueue, inTab, ledgerAmount, openValue, overSla, queueStatus, queueTab, queueTabs, receiptOf, receiptSubject, transferOf, slaDays, typeTone } from "../src/lib/clearline/merchant/exception-queue";

const NOW = Date.parse("2026-12-10T00:00:00.000Z"), DAY = 86_400_000;
const base = { status: "open", noteCount: 0, evidenceCount: 0, pendingResolution: false, writtenOff: false };
const UNDER = "M4.tolerance.underpayment_beyond_band", RECEIPT = "M2.reference.unidentified_receipt";

describe("exception queue (v4 M3b)", () => {
  it("names a status from stored facts only", () => {
    expect(queueStatus(base)).toBe("open");
    expect(queueStatus({ ...base, noteCount: 1 })).toBe("investigating");
    expect(queueStatus({ ...base, evidenceCount: 1 })).toBe("investigating");
    expect(queueStatus({ ...base, status: "in_review" })).toBe("investigating");
    // an approved write-off does not close anything by itself: only a closed exception reads Written off
    expect(queueStatus({ ...base, writtenOff: true })).toBe("open");
    expect(queueStatus({ ...base, status: "resolved", noteCount: 2 })).toBe("resolved");
    expect(queueStatus({ ...base, status: "resolved", writtenOff: true })).toBe("written_off");
  });

  it("the Open tab holds everything not closed; All holds every row; an unknown tab is Open", () => {
    const rows = (["open", "open", "investigating", "resolved", "written_off"] as const).map((s) => ({ queueStatus: s }));
    expect(queueTabs(rows, "open").map((t) => [t.label, t.count])).toEqual([["Open", 3], ["Investigating", 1], ["Resolved", 1], ["Written off", 1], ["All", 5]]);
    expect(queueTabs(rows, "resolved").filter((t) => t.current).map((t) => t.id)).toEqual(["resolved"]);
    expect(queueTab("nonsense")).toBe("open");
    expect(inTab("open", "written_off")).toBe(false);
  });

  it("is late only when open longer than the type's target", () => {
    expect([slaDays(UNDER), slaDays(RECEIPT), slaDays("M5.batch.not_tied")]).toEqual([3, 5, 3]);
    const at = (type: string, days: number, extra = 0) => overSla({ type, openedAt: new Date(NOW - days * DAY - extra).toISOString(), queueStatus: "open" }, NOW);
    expect(at(UNDER, 3)).toBe(false);
    expect(at(UNDER, 3, 1)).toBe(true);
    expect(at(RECEIPT, 4)).toBe(false);
    expect(overSla({ type: UNDER, openedAt: new Date(NOW - 90 * DAY).toISOString(), queueStatus: "resolved" }, NOW)).toBe(false);
  });

  it("uses an entity's own age targets when it has them (B108)", () => {
    const mine = ageTargetsOf({ ageTargetUnderpaymentDays: 1, ageTargetUnidentifiedDays: 10, ageTargetOtherDays: 7 });
    expect([slaDays(UNDER, mine), slaDays(RECEIPT, mine), slaDays("M5.batch.not_tied", mine)]).toEqual([1, 10, 7]);
    expect(ageTargetsOf(null)).toEqual({ underpayment: 3, unidentified: 5, other: 3 });
    const opened = new Date(NOW - 2 * DAY).toISOString();
    // two days old: over a 1-day target, inside the default 3 days
    expect(overSla({ type: UNDER, openedAt: opened, queueStatus: "open", targetDays: slaDays(UNDER, mine) }, NOW)).toBe(true);
    expect(overSla({ type: UNDER, openedAt: opened, queueStatus: "open" }, NOW)).toBe(false);
    expect(filterQueue([{ ownerUserId: null, type: UNDER, entityId: "E1", openedAt: opened, queueStatus: "open" as const, targetDays: 1 }],
      { entity: null, type: null, owner: null, sla: "over" }, "u1", NOW)).toHaveLength(1);
    expect(ageTargetsLine([])).toBe("Age targets: underpayments 3 days, unidentified 5 days, others 3 days.");
    expect(ageTargetsLine([mine, mine])).toBe("Age targets: underpayments 1 day, unidentified 10 days, others 7 days.");
    expect(ageTargetsLine([mine, ageTargetsOf(null)])).toBe("Age targets differ by entity; each row shows its own.");
  });

  it("filters by owner, type, entity and age; an unknown value matches nothing", () => {
    const row = (ownerUserId: string | null, days: number, type = UNDER, entityId = "E1") => ({ ownerUserId, type, entityId, openedAt: new Date(NOW - days * DAY).toISOString(), queueStatus: "open" as const });
    const rows = [row("u1", 1), row("u2", 9), row(null, 2, RECEIPT, "E2")];
    const f = (x: Partial<Parameters<typeof filterQueue>[1]>) => filterQueue(rows, { entity: null, type: null, owner: null, sla: null, ...x }, "u1", NOW).map((r) => rows.indexOf(r));
    expect(f({})).toEqual([0, 1, 2]);
    expect(f({ owner: "me" })).toEqual([0]);
    expect(f({ owner: "none" })).toEqual([2]);
    expect(f({ owner: "u2", sla: "over" })).toEqual([1]);
    expect(f({ entity: "E2", type: RECEIPT })).toEqual([2]);
    // B234, mockup 05: "Me and unassigned" and "Older than 2 days"
    expect(f({ owner: "mine" })).toEqual([0, 2]);
    expect(f({ sla: "2d" })).toEqual([1]);
    expect(f({ owner: "mine", sla: "2d" })).toEqual([]);
    expect(filterQueue([{ ...rows[1], queueStatus: "resolved" as const }], { entity: null, type: null, owner: null, sla: "2d" }, "u1", NOW)).toEqual([]);
    expect(f({ sla: "x" })).toEqual([]);
    expect(f({ type: "x" })).toEqual([]);
  });

  it("signs the amount, never shows an unrated one, and sums per currency as bigint", () => {
    const inv = { invoice: { currency: "SGD" } };
    expect(ledgerAmount({ ...inv, openBalanceMinor: "32400" }, false)).toEqual({ kind: "fiat", minor: "-32400", currency: "SGD" });
    expect(ledgerAmount({ ...inv, openBalanceMinor: "0", customerOverpaymentMinor: "4000" }, false)).toEqual({ kind: "fiat", minor: "4000", currency: "SGD" });
    expect(ledgerAmount({ ...inv, openBalanceMinor: "0" }, true)).toEqual({ kind: "needs_rate" });
    expect(ledgerAmount({ ...inv, openBalanceMinor: "0" }, false)).toBeNull();
    const big = "9007199254740993"; // above 2^53: exact only as bigint
    expect(openValue([{ amount: { kind: "fiat", minor: `-${big}`, currency: "SGD" } }, { amount: { kind: "fiat", minor: "1", currency: "SGD" } },
      { amount: { kind: "fiat", minor: "5", currency: "INR" } }, { amount: null }, { amount: { kind: "token", base: "1", decimals: 6, symbol: "USDC" } }]))
      .toEqual({ totals: [{ currency: "INR", minor: "5" }, { currency: "SGD", minor: "9007199254740994" }], withoutValue: 2 });
  });

  it("reads the transfer out of an unidentified receipt's id", () => {
    expect(receiptOf("EX-UR-tron-ab-cd-3")).toEqual({ network: "tron", txHash: "ab-cd", logIndex: 3 });
    expect(receiptOf("EX-BK-24823")).toBeNull();
    expect([typeTone(UNDER), typeTone("M4.tolerance.overpayment"), typeTone("M3.currency.token_mismatch")]).toEqual(["exception", "review", "review"]);
  });

  it("reads the transfer key of a transfer-level exception, never of a receipt (B292)", () => {
    expect(transferOf("EX-0x24290c179b8a5d94fae0cc209574531d05af64cd9fef125db6d84c6308a634c4-50")).toEqual({ txHash: "0x24290c179b8a5d94fae0cc209574531d05af64cd9fef125db6d84c6308a634c4", logIndex: 50 });
    expect(transferOf("EX-fict_tron_tx_LT-XQ-0")).toEqual({ txHash: "fict_tron_tx_LT-XQ", logIndex: 0 });
    expect(transferOf("EX-UR-tron-abc-0")).toBeNull();
    expect(transferOf("EX-INV-2003")).toEqual({ txHash: "INV", logIndex: 2003 }); // only a key: the caller never reads an invoice's exception this way
  });

  it("names a receipt no invoice claims by its sender, as in mockup 05 (B215)", () => {
    const r = { network: "base", txHash: "0xabcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789" };
    expect(receiptSubject(r, "0x5c1d000000000000000000000000000000a903", "Base")).toEqual({ text: "0x5c1d…a903 · Base", address: true,
      title: `Sender 0x5c1d000000000000000000000000000000a903. Transaction ${r.txHash}.` });
    // the transaction hash is never shown in the sender's place
    for (const missing of [null, "  "]) {
      const v = receiptSubject(r, missing, "Tron");
      expect(v).toMatchObject({ text: "Sender not on file · Tron", address: false });
      expect(v.text).not.toContain("0xabcd");
      expect(v.title).toContain(r.txHash);
    }
    expect(receiptSubject(r, "TShort", "Tron").text).toBe("TShort · Tron");
    // B216: a sender that already paid one customer is named after it; the address stays in the title
    expect(receiptSubject(r, "0x5c1d000000000000000000000000000000a903", "Base", "Kite Studio (fictional)")).toEqual({ text: "Kite Studio (fictional) · Base", address: false,
      title: `Sender 0x5c1d000000000000000000000000000000a903, which paid Kite Studio (fictional) before. Transaction ${r.txHash}.` });
    expect(receiptSubject(r, null, "Base", "Kite Studio (fictional)").text, "no sender, no name").toBe("Sender not on file · Base");
    expect(receiptSubject(r, "0x5c1d000000000000000000000000000000a903", "Base", " ").text).toBe("0x5c1d…a903 · Base");
  });
});
