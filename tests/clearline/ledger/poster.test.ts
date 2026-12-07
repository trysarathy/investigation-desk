/** Platform plan C5: one poster interface; QuickBooks refuses as "not built", Xero waits for the posting rules' sign-off. */
import { describe, expect, it } from "vitest";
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

  it("Xero refuses with AWAITING_SIGN_OFF until C3 is built after the sign-off", async () => {
    const p = posterFor("xero");
    expect([p.provider, p.built]).toEqual(["xero", false]);
    await expect(p.post(req)).rejects.toMatchObject({ code: "AWAITING_SIGN_OFF" });
  });
});
