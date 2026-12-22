/**
 * v4 M6 (B114): taking back a record Clearline wrote to Xero. Requests as Xero documents them (cited in
 * src/lib/accounting/connect/api.ts): POST /Payments/{id} {Status: DELETED}; a draft manual journal is DELETED and a
 * posted one VOIDED through POST /ManualJournals/{id}, Narration and lines sent back unchanged. Fictional ids only.
 */
import { describe, expect, it } from "vitest";
import { deleteXeroPayment, LedgerWriteRefused, reverseXeroJournal, type LedgerFetch, type LedgerSession } from "@/lib/accounting/connect/api";
import { LedgerCallFailed } from "@/lib/accounting/connect/providers";
import { LedgerRateLimiter } from "@/lib/accounting/connect/rate-limit";
import { posterFor } from "@/lib/accounting/post/poster";

const BASE = "https://api.xero.com/api.xro/2.0";
const PAY = "11111111-2222-4333-8444-555555555555";
const MJ = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
type Seen = { url: string; method: string; headers: Record<string, string>; body?: unknown };
type Answer = { status?: number; body?: unknown };

function session(answers: Answer[], provider: "xero" | "qbo" = "xero") {
  const seen: Seen[] = [];
  const fetchFn: LedgerFetch = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const a = answers.shift() ?? { status: 500 };
    const status = a.status ?? 200;
    return { ok: status < 300, status, headers: { get: () => null }, json: async () => a.body, text: async () => "" };
  };
  const s: LedgerSession = { config: { provider, env: "sandbox", apiBase: BASE } as never, tenantId: "tenant-fictional", accessToken: async () => "token-fictional", fetchFn, limiter: new LedgerRateLimiter() };
  return { s, seen };
}
const lines = [{ LineAmount: 10, AccountCode: "404", Description: "Provider fees" }, { LineAmount: -10, AccountCode: "090", Description: "Stablecoin Clearing" }];
const journal = (Status: string) => ({ ManualJournals: [{ ManualJournalID: MJ, Narration: "Clearline JP-SETL-B1 (fictional)", Status, JournalLines: lines }] });

describe("deleteXeroPayment", () => {
  it("sends one POST to the payment with Status DELETED and the idempotency key", async () => {
    const { s, seen } = session([{ body: { Payments: [{ PaymentID: PAY, Status: "DELETED" }] } }]);
    expect(await deleteXeroPayment(s, PAY, "cl-xr-1")).toBe("DELETED");
    expect(seen).toHaveLength(1);
    expect([seen[0].method, seen[0].url, seen[0].headers["Idempotency-Key"], seen[0].headers["xero-tenant-id"]]).toEqual(["POST", `${BASE}/Payments/${PAY}`, "cl-xr-1", "tenant-fictional"]);
    expect(seen[0].body).toEqual({ Status: "DELETED" });
  });

  it("fails when Xero does not answer DELETED, and passes on Xero's validation message for a 400", async () => {
    const a = session([{ body: { Payments: [{ PaymentID: PAY, Status: "AUTHORISED" }] } }]);
    await expect(deleteXeroPayment(a.s, PAY, "k")).rejects.toThrow(/did not confirm the payment as deleted/);
    const b = session([{ status: 400, body: { Elements: [{ ValidationErrors: [{ Message: "Payment is part of a batch (fictional)" }] }] } }]);
    await expect(deleteXeroPayment(b.s, PAY, "k")).rejects.toThrow(/Payment is part of a batch/);
  });

  it("refuses QuickBooks and anything that is not a Xero id, sending nothing", async () => {
    const q = session([], "qbo");
    await expect(deleteXeroPayment(q.s, PAY, "k")).rejects.toMatchObject({ code: "NOT_XERO" });
    const x = session([]);
    for (const bad of ["../Invoices", `${PAY}?x=1`, "pay-1", ""]) await expect(deleteXeroPayment(x.s, bad, "k")).rejects.toBeInstanceOf(LedgerWriteRefused);
    expect([...q.seen, ...x.seen]).toHaveLength(0);
  });
});

describe("reverseXeroJournal", () => {
  it("a DRAFT journal is deleted: read it, then POST it back unchanged with Status DELETED", async () => {
    const { s, seen } = session([{ body: journal("DRAFT") }, { body: journal("DELETED") }]);
    expect(await reverseXeroJournal(s, MJ, "cl-xr-mj")).toEqual({ status: "DELETED", already: false });
    expect(seen.map((x) => [x.method, x.url])).toEqual([["GET", `${BASE}/ManualJournals/${MJ}`], ["POST", `${BASE}/ManualJournals/${MJ}`]]);
    expect(seen[1].headers["Idempotency-Key"]).toBe("cl-xr-mj");
    expect(seen[1].body).toEqual({ ManualJournals: [{ ManualJournalID: MJ, Narration: "Clearline JP-SETL-B1 (fictional)", JournalLines: lines, Status: "DELETED" }] });
  });

  it("a POSTED journal (a person posted the draft in Xero) is voided", async () => {
    const { s, seen } = session([{ body: journal("POSTED") }, { body: journal("VOIDED") }]);
    expect(await reverseXeroJournal(s, MJ, "k")).toEqual({ status: "VOIDED", already: false });
    expect((seen[1].body as { ManualJournals: { Status: string }[] }).ManualJournals[0].Status).toBe("VOIDED");
  });

  it("already deleted or voided: nothing is sent; archived or unknown: refused, nothing sent", async () => {
    for (const st of ["DELETED", "VOIDED"] as const) {
      const { s, seen } = session([{ body: journal(st) }]);
      expect(await reverseXeroJournal(s, MJ, "k")).toEqual({ status: st, already: true });
      expect(seen.map((x) => x.method)).toEqual(["GET"]);
    }
    for (const st of ["ARCHIVED", ""]) {
      const { s, seen } = session([{ body: journal(st) }]);
      await expect(reverseXeroJournal(s, MJ, "k")).rejects.toMatchObject({ code: "NOT_REVERSIBLE" });
      expect(seen.map((x) => x.method)).toEqual(["GET"]);
    }
  });

  it("fails without writing when Xero returns another journal or no lines, or does not confirm the change", async () => {
    const other = session([{ body: { ManualJournals: [{ ...journal("DRAFT").ManualJournals[0], ManualJournalID: PAY }] } }]);
    await expect(reverseXeroJournal(other.s, MJ, "k")).rejects.toBeInstanceOf(LedgerCallFailed);
    const bare = session([{ body: { ManualJournals: [{ ...journal("DRAFT").ManualJournals[0], JournalLines: [] }] } }]);
    await expect(reverseXeroJournal(bare.s, MJ, "k")).rejects.toThrow(/without its lines/);
    expect([...other.seen, ...bare.seen].map((x) => x.method)).toEqual(["GET", "GET"]);
    const stuck = session([{ body: journal("DRAFT") }, { body: journal("DRAFT") }]);
    await expect(reverseXeroJournal(stuck.s, MJ, "k")).rejects.toThrow(/did not confirm the journal as deleted/);
  });
});

describe("poster.reverse", () => {
  it("Xero: a payment and a journal go to the right request; QuickBooks and an unconnected Xero refuse", async () => {
    const { s, seen } = session([{ body: { Payments: [{ PaymentID: PAY, Status: "DELETED" }] } }, { body: journal("DELETED") }]);
    const p = posterFor("xero", s);
    expect(await p.reverse({ kind: "payment", externalId: PAY, idempotencyKey: "k1" })).toEqual({ status: "reversed", ledgerStatus: "DELETED", already: false, externalId: PAY });
    expect(await p.reverse({ kind: "manual_journal", externalId: MJ, idempotencyKey: "k2" })).toEqual({ status: "reversed", ledgerStatus: "DELETED", already: true, externalId: MJ });
    expect(seen.map((x) => x.method)).toEqual(["POST", "GET"]);
    await expect(posterFor("qbo").reverse({ kind: "payment", externalId: PAY, idempotencyKey: "k" })).rejects.toMatchObject({ code: "NOT_BUILT" });
    await expect(posterFor("xero").reverse({ kind: "payment", externalId: PAY, idempotencyKey: "k" })).rejects.toMatchObject({ code: "NOT_CONNECTED" });
  });
});
