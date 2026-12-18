/**
 * v3 Step 9 (master prompt §3 WOW 5 acceptance): "PDF generated in < 10 s for 5,000 payments". A fictional month of
 * 5,000 payments with 250 open exceptions, 120 settlement bridges and 400 journals (all synthetic, deterministic) is
 * rendered to the month-end PDF with the certificate first, plus certificate.json and payments.csv, and timed.
 * The time is printed with its n so docs/MATCHING_EVALS.md / PROGRESS.md can quote it with the machine it ran on.
 */
import { describe, expect, it } from "vitest";
import { certificateFiles, certificateVerdict } from "../src/lib/clearline/exports/certificate";
import { monthEndChecks, monthEndPdf, type MonthEndPackModel, type PackBridge, type PackEvidence, type PackException, type PackJournal } from "../src/lib/clearline/exports/month-end-pack";

const N = 5_000, EXCEPTIONS = 250, BRIDGES = 120, JOURNALS = 400;
const id = (p: string, i: number) => `${p}-${String(i).padStart(5, "0")}`;

function bigMonth(): MonthEndPackModel {
  const exceptions: PackException[] = Array.from({ length: EXCEPTIONS }, (_, i) => ({ id: id("EX", i), orderId: id("INV", i * 20), ownerRole: "finance", owner: "Sample owner",
    reason: `Underpaid by SGD ${(i % 90) + 1}.40.`, nextStep: "Ask the customer.", openedAt: "2026-11-28T00:00:00Z", ageDays: 3, bucket: "0–7 days" }));
  const open = new Set(exceptions.map((e) => e.orderId));
  const evidence: PackEvidence[] = Array.from({ length: N }, (_, i) => ({ orderId: id("INV", i), decision: open.has(id("INV", i)) ? "exception" : i % 7 === 0 ? "matched_with_difference" : "matched",
    bankEvidence: "bank_line", bankEvidenceLabel: "Bank line", settled: true, chainTransfers: 1, providerRecords: i % 2, packPath: `payments/${id("INV", i)}` }));
  const bridges: PackBridge[] = Array.from({ length: BRIDGES }, (_, i) => ({ batchId: id("BATCH", i), providerDay: `2026-11-${String((i % 30) + 1).padStart(2, "0")}`, currency: "SGD",
    grossMinor: "1000000", feesMinor: "1500", refundsMinor: "0", netMinor: "998500", bankLineId: id("BL", i), bankLine: `Provider payout ${i}`, tied: true, settlementVerified: true,
    bankEvidence: "bank_line", bankEvidenceLabel: "Bank line", settled: true, payments: 40 }));
  const journals: PackJournal[] = Array.from({ length: JOURNALS }, (_, i) => ({ id: id("JP", i), entryDate: "2026-11-30", pattern: "P1", label: "Customer payment", requiresApprovalOf: "Approver",
    lines: [{ side: "debit", account: "1210", accountName: "Stablecoin clearing", amountMinor: "12500" }, { side: "credit", account: "1200", accountName: "Accounts receivable", amountMinor: "12500" }] }));
  return {
    label: "SAMPLE DATA. Fictional company, not a customer.", marking: "Fictional", organisation: "Straits Demo (fictional)", month: "2026-11",
    generatedAt: "2026-12-01T00:00:00Z", agesAsOf: "2026-12-01T00:00:00Z",
    entity: { id: "ENT-SG-01", name: "Straits Demo Pte Ltd (fictional)", currency: "SGD", timezone: "Asia/Singapore" },
    postingRules: { signed: false, version: "v3", signedBy: null, signedAt: null },
    bridges, receivable: [], exceptions, exceptionBuckets: [{ label: "0–7 days", count: EXCEPTIONS }], writeoffs: [],
    fx: { available: false, reason: "No foreign balances." } as MonthEndPackModel["fx"], journals, evidence,
    sources: [{ fileType: "bank_statement", files: 1, lastLoadedAt: "2026-12-01T09:30:00Z" }, { fileType: "orders", files: 2, lastLoadedAt: "2026-12-01T09:31:00Z" }],
    chainChecks: [{ purpose: "transfers", status: "ok", count: 30 }, { purpose: "issuer_freeze", status: "ok", count: 12 }],
  };
}

describe("certificate on a 5,000-payment month (WOW 5: < 10 s)", () => {
  it("renders the month-end PDF with the certificate, certificate.json and payments.csv in under 10 seconds", async () => {
    const m = bigMonth();
    const t0 = performance.now();
    const checks = monthEndChecks(m);
    const pdf = await monthEndPdf(m, checks);
    const files = certificateFiles(m, checks);
    const ms = performance.now() - t0;
    console.log(`[certificate timing] n=${N} payments, ${EXCEPTIONS} open exceptions, ${BRIDGES} bridges, ${JOURNALS} journals: PDF ${(pdf.length / 1024).toFixed(0)} KiB + JSON + CSV in ${ms.toFixed(0)} ms`);
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
    expect(files.paymentsCsv.trimEnd().split("\r\n").length - 1).toBe(N);
    const v = certificateVerdict(m, checks);
    expect(v.closed).toBe(false);
    expect(v.counts.payments).toBe(N);
    expect(v.counts.openExceptions).toBe(EXCEPTIONS);
    expect(ms).toBeLessThan(10_000);
  }, 30_000);
});
