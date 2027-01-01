import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { shortExceptionLabel, txCause, TX_DEFAULT_COLUMNS } from "@/lib/clearline/merchant/tx-status";
import { EXCEPTION_TYPES, REORG_TYPE, exceptionTypeLabel } from "@/lib/clearline/merchant/close-cockpit";
import { RULES } from "@/lib/clearline/merchant/rules";
import { PaymentsTable, type PaymentsTableRow } from "@/components/merchant/payments-table";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const row = (o: Partial<PaymentsTableRow>): PaymentsTableRow => ({ label: "", orderId: "INV-1", entityId: "SG", decision: "matched", ruleId: "M4.match.no_difference", invoiceMinor: "100000", currency: "SGD",
  creditedMinor: "100000", openBalanceMinor: "0", balanceLabel: "Paid", differenceTypes: [], networks: ["tron"], tokens: [], batchIds: [], txHashes: ["ab".repeat(32)],
  transfers: [{ network: "tron", txHash: "ab".repeat(32), symbol: "USDT", from: null, to: "T1", toLabel: "Treasury – Tron" }], pendingTransfers: 0, depositAddresses: [], ageDays: 1, received: [],
  receivedAt: "2026-12-01T02:14:22Z", utcOffsetMinutes: 480, parts: null, ...o } as PaymentsTableRow);
const html = (r: PaymentsTableRow) => renderToStaticMarkup(createElement(PaymentsTable, { rows: [r] }));

describe("v4 M3b: the Transactions status column", () => {
  it("names the cause of a payment that is not closed, in the exception queue's words", () => {
    expect(txCause("exception", "M4.tolerance.underpayment_beyond_band")).toBe("Underpaid");
    expect(txCause("exception", "M4.tolerance.overpayment_beyond_band")).toBe("Overpaid");
    expect(txCause("exception", "M1.identity.wrong_network")).toBe("Wrong network");
    expect(txCause("suggested_for_review", "M1.finality.pending")).toBe("Not final yet");
    expect(txCause("exception", "M5.batch.not_tied")).toBe("Batch not tied");
    expect(txCause("suggested_for_review", "M9.rule.without_a_name")).toBe("Needs review");
  });
  it("B307: one short name per queue type, for the chip and the Overview's Exceptions by type", () => {
    expect(shortExceptionLabel("Batch does not tie to the bank")).toBe("Batch not tied");
    expect(shortExceptionLabel("Provider claim with no transfer")).toBe("Claim with no transfer");
    expect(shortExceptionLabel("Underpaid beyond policy")).toBe("Underpaid");
    expect(shortExceptionLabel("Look-alike address")).toBe("Look-alike address");
    for (const type of EXCEPTION_TYPES) expect(shortExceptionLabel(exceptionTypeLabel(type)).length, type).toBeLessThanOrEqual(exceptionTypeLabel(type).length);
  });
  it("never puts a cause on a matched payment, and never shows a rule id", () => {
    for (const rule of Object.keys(RULES)) {
      expect(txCause("matched", rule)).toBeNull();
      expect(txCause("matched_with_difference", rule)).toBeNull();
      expect(txCause("exception", rule) ?? "").not.toMatch(/^M\d\./);
      expect((txCause("exception", rule) ?? "").length, rule).toBeLessThanOrEqual(36);
    }
    for (const type of EXCEPTION_TYPES.filter((x) => x !== REORG_TYPE)) expect(txCause("exception", type), type).toBeTruthy();
  });
  it("shows the mockup's columns first, in its order, with the cause on the chip and the decision read out", () => {
    const x = html(row({ decision: "exception", ruleId: "M4.tolerance.underpayment_beyond_band" }));
    const heads = [...x.matchAll(/<th[^>]*scope="col"[^>]*>(?:<button[^>]*>)?([^<]*)/g)].map((m) => m[1]);
    expect(heads).toEqual(["Invoice", "Time (GMT+8)", "Chain", "Token", "Tx hash", "From", "To", "Amount", "Finality", "Status"]);
    expect(heads).toHaveLength(TX_DEFAULT_COLUMNS.length);
    expect(x).toMatch(/data-testid="payment-cause">Underpaid<.*data-testid="decision-chip">Exception</);
    expect(html(row({}))).toMatch(/data-testid="decision-chip">Matched</);
    expect(html(row({}))).not.toContain("payment-cause");
  });
});

describe("B387: Transactions Time column with entities in several time zones", () => {
  const two = () => renderToStaticMarkup(createElement(PaymentsTable, { rows: [row({ orderId: "INV-1" }), row({ orderId: "INV-2", entityId: "AE", utcOffsetMinutes: 240 })] }));
  it("names each row's zone in its cell when the header cannot name one", () => {
    const h = two();
    expect(h).toContain("1 Dec 10:14:22 <span");
    expect(h).toMatch(/payment-time-zone">GMT\+8</);
    expect(h).toMatch(/payment-time-zone">GMT\+4</);
  });
  it("keeps the zone in the header alone when every row shares one", () => {
    const h = html(row({}));
    expect(h).toContain("Time (GMT+8)");
    expect(h).not.toContain("payment-time-zone");
  });
});
