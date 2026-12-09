/** Platform plan C5: one poster interface; QuickBooks refuses as "not built", Xero posts through a connected session. */
import { describe, expect, it } from "vitest";
import { LedgerRateLimiter } from "@/lib/accounting/connect/rate-limit";
import { LedgerPostRefused, posterFor, type PostingRequest } from "@/lib/accounting/post/poster";

const req: PostingRequest = {
  idempotencyKey: "clearline:org-fictional:JP-0001:1", kind: "payment", date: "2026-12-01", currency: "SGD",
  reference: "BK-24817 · fict_tron_tx", lines: [{ account: "090", amount: "1348.65", description: "Clearline payment (fictional)" }], invoiceId: "INV-FICTIONAL",
};

describe("ledger posters", () => {
  it("QuickBooks Online is an interface only: it refuses with NOT_BUILT and posts nothing", async () => {
    const p = posterFor("qbo");
    expect([p.provider, p.built]).toEqual(["qbo", false]);
    await expect(p.post(req)).rejects.toMatchObject({ code: "NOT_BUILT", message: expect.stringContaining("not built") });
    await expect(p.post(req)).rejects.toBeInstanceOf(LedgerPostRefused);
  });

  it("Xero without a connected session refuses with NOT_CONNECTED and sends nothing", async () => {
    const p = posterFor("xero");
    expect([p.provider, p.built]).toEqual(["xero", false]);
    await expect(p.post(req)).rejects.toMatchObject({ code: "NOT_CONNECTED" });
  });

  it("Xero with a session sends one payment to the invoice, with the idempotency key, and returns Xero's id", async () => {
    const sent: { url: string; init: { method: string; headers: Record<string, string>; body?: string } }[] = [];
    const session = {
      config: { provider: "xero" as const, env: "sandbox" as const, apiBase: "https://api.xero.com/api.xro/2.0" } as never, tenantId: "tenant-fictional",
      accessToken: async () => "token-fictional", limiter: new LedgerRateLimiter(),
      fetchFn: async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => { sent.push({ url, init }); return { ok: true, status: 200, json: async () => ({ Payments: [{ PaymentID: "pay-1" }] }), text: async () => "" }; },
    };
    const p = posterFor("xero", session);
    expect(p.built).toBe(true);
    expect(await p.post(req)).toEqual({ status: "posted", externalId: "pay-1", idempotencyKey: req.idempotencyKey });
    expect(sent).toHaveLength(1);
    expect(sent[0].init.method).toBe("PUT");
    expect(sent[0].url).toBe("https://api.xero.com/api.xro/2.0/Payments");
    expect(sent[0].init.headers["Idempotency-Key"]).toBe(req.idempotencyKey);
    expect(JSON.parse(sent[0].init.body!).Payments[0]).toMatchObject({ Invoice: { InvoiceID: "INV-FICTIONAL" }, Account: { Code: "090" }, Amount: 1348.65, Date: "2026-12-01" });
  });

  it("Xero: a manual journal is written as a DRAFT (decision 1, 2026-12-08), never POSTED", async () => {
    const sent: { url: string; body: { ManualJournals: { Status: string; JournalLines: { LineAmount: number }[] }[] } }[] = [];
    const session = {
      config: { provider: "xero" as const, env: "sandbox" as const, apiBase: "https://api.xero.com/api.xro/2.0" } as never, tenantId: "tenant-fictional",
      accessToken: async () => "token-fictional", limiter: new LedgerRateLimiter(),
      fetchFn: async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => { sent.push({ url, body: JSON.parse(init.body!) }); return { ok: true, status: 200, json: async () => ({ ManualJournals: [{ ManualJournalID: "mj-1", Status: "DRAFT" }] }), text: async () => "" }; },
    };
    const mj: PostingRequest = { idempotencyKey: "cl-xp-fictional-mj", kind: "manual_journal", date: "2026-12-01", currency: "SGD", reference: "Clearline JP-SETL-B1: settlement (fictional)",
      lines: [{ account: "404", amount: "10.00", description: "Provider fees" }, { account: "090", amount: "-10.00", description: "Stablecoin Clearing" }] };
    expect(await posterFor("xero", session).post(mj)).toEqual({ status: "posted", externalId: "mj-1", idempotencyKey: mj.idempotencyKey });
    expect(sent.map((x) => x.url)).toEqual(["https://api.xero.com/api.xro/2.0/ManualJournals"]);
    expect(sent[0].body.ManualJournals.map((m) => m.Status)).toEqual(["DRAFT"]);
    expect(sent[0].body.ManualJournals[0].JournalLines.map((l) => l.LineAmount)).toEqual([10, -10]);
  });
});
