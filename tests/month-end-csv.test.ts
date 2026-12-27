/** v4 M6 (B112): the month-end pack as one CSV, from a hand-built fictional model. Test mode · illustrative data. */
import { describe, expect, it } from "vitest";
import { MONTH_END_CSV_COLUMNS, custodianSummary, monthEndCsv, type MonthEndPackModel, type PackCheck, type PackOffchain } from "../src/lib/clearline/exports/month-end-pack";

const ok: PackCheck = { id: "journals.balanced", description: "Journals balance", left: "SGD 10.00", right: "SGD 10.00", agrees: true };
const base = (over: Partial<MonthEndPackModel> = {}): MonthEndPackModel => ({
  label: "SAMPLE DATA", marking: "Fictional", organisation: "Straits Demo", month: "2026-11", generatedAt: "2026-12-01T00:00:00Z", agesAsOf: "2026-12-01T00:00:00Z",
  entity: { id: "ENT-SG-01", name: "Straits Demo Pte Ltd", currency: "SGD", timezone: "Asia/Singapore" },
  postingRules: { signed: false, version: "v3", signedBy: null, signedAt: null },
  bridges: [], receivable: [], exceptions: [], exceptionBuckets: [], writeoffs: [], fx: { available: false, reason: "No foreign balances." }, journals: [], evidence: [], ...over,
});
const parse = (csv: string) => csv.split("\r\n").filter(Boolean);

describe("monthEndCsv", () => {
  it("header first, CRLF line ends, every row has every column, an empty month invents nothing", () => {
    const csv = monthEndCsv(base(), [ok]);
    expect(csv.endsWith("\r\n")).toBe(true);
    const l = parse(csv);
    expect(l[0]).toBe(MONTH_END_CSV_COLUMNS.join(","));
    expect(l.slice(1).map((x) => x.split(",")[0])).toEqual(["summary", "summary", "summary", "summary", "summary", "summary", "summary", "summary", "check", "fx"]);
    expect(csv).toMatch(/not_signed/);
    expect(csv).toMatch(/Nothing was posted to any ledger/);
  });
  it("amounts are exact decimals written as numbers, even past 2^53, negatives included", () => {
    const big = "123456789012345678901"; // 1,234,567,890,123,456,789.01 SGD
    const csv = monthEndCsv(base({
      journals: [{ id: "J-1", entryDate: "2026-11-30", pattern: "settlement", label: "Draft", requiresApprovalOf: "", lines: [
        { side: "debit", account: "bank", accountName: "Bank", amountMinor: big }, { side: "credit", account: "provider_clearing", accountName: "Provider clearing", amountMinor: big }] }],
      fx: { available: true, functionalCurrency: "SGD", closingAt: "2026-11-30T15:59:59Z", rates: [], proposalIds: ["FX-1"], note: "Proposals only.",
        items: [{ ref: "receivable in USD", currency: "USD", foreignMinor: "-500", status: "proposed", closingMinor: "-680", carryingMinor: "-670", differenceMinor: "-10", note: "FX-1" }] },
    }), [ok]);
    const jl = parse(csv).filter((x) => x.startsWith("journal_line,"));
    expect(jl).toHaveLength(2);
    expect(jl[0].split(",")[5]).toBe("1234567890123456789.01");
    expect(parse(csv).find((x) => x.startsWith("fx,"))!.split(",")[5]).toBe("-5.00");
  });
  it("text that could run as a formula is neutralised; commas and quotes are quoted", () => {
    const csv = monthEndCsv(base({
      exceptions: [{ id: "EX-1", orderId: "=HYPERLINK(\"http://x\")", ownerRole: "finance", owner: "@Ana", reason: "Underpaid, by \"12.40\".", nextStep: "+Ask", openedAt: "2026-11-30T00:00:00Z", ageDays: 3, bucket: "0–7 days" }],
    }), [ok]);
    const row = parse(csv).find((x) => x.startsWith("exception,"))!;
    expect(row).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(row).not.toMatch(/,=|,\+|,@|,-[A-Za-z]/);
    expect(row).toContain(`"Underpaid, by ""12.40"". Next: +Ask Age 3 day(s)."`);
  });
  it("one row per check, evidence payment, journal line, write-off, source and chain check", () => {
    const csv = monthEndCsv(base({
      evidence: [{ orderId: "INV-1", decision: "matched", bankEvidence: "bank_line", bankEvidenceLabel: "Bank line", settled: true, chainTransfers: 1, providerRecords: 1, packPath: "/api/x?order=INV-1" }],
      writeoffs: [{ id: "W-1", orderId: "INV-2", amountMinor: "12", currency: "SGD", status: "approved", preparedBy: "Ana", approvedBy: "Ben", decidedAt: "2026-11-29T00:00:00Z" }],
      sources: [{ fileType: "bank_statement", files: 2, lastLoadedAt: "2026-11-30T00:00:00Z" }], chainChecks: [{ purpose: "transfers", status: "ok", count: 4 }],
    }), [ok, { ...ok, id: "x", agrees: false }]);
    const secs = parse(csv).slice(1).map((x) => x.split(",")[0]);
    expect(secs.filter((s) => s === "check")).toHaveLength(2);
    for (const s of ["evidence", "writeoff", "source", "chain_check"]) expect(secs.filter((x) => x === s), s).toHaveLength(1);
    expect(parse(csv).find((x) => x.startsWith("writeoff,"))!.split(",")[5]).toBe("0.12");
    expect(csv).toContain(",differs,");
  });
  it("custodian movements (B242): one row each, exact amounts, out negative, the on-chain state as status; none when the model has none", async () => {
    expect(parse(monthEndCsv(base(), [ok])).some((x) => x.startsWith("custodian_movement,"))).toBe(false);
    const mv = (over: Partial<PackOffchain>): PackOffchain => ({ occurredAt: "2026-11-03T09:15:00.000Z", kind: "Custodian", source: "Vault (fictional)", account: "Vault 3", externalId: "cv-1",
      direction: "Received", amount: "9007199254.740993", symbol: "USDC", network: "ethereum", txHash: "0xabc", onChain: "final", ...over });
    const xs = [mv({}), mv({ externalId: "cv-2", direction: "Sent", amount: "12.500000", onChain: "amount_differs" }), mv({ externalId: "=cv-3", network: null, txHash: null, onChain: "no_hash" })];
    const rows = parse(monthEndCsv(base({ custodian: xs }), [ok])).filter((x) => x.startsWith("custodian_movement,"));
    expect(rows.map((r) => r.split(",")[5])).toEqual(["9007199254.740993", "-12.500000", "9007199254.740993"]);
    expect(rows.map((r) => r.split(",")[6])).toEqual(["final", "amount_differs", "no_hash"]);
    expect(rows[0]).toContain("On chain, final");
    expect(rows[2]).toContain(`'=cv-3`);
    expect(rows[2]).toContain("no network or hash in the file");
    expect(custodianSummary(xs)).toBe("On chain, final: 1 · On chain, amount differs: 1 · No hash in the file: 1");
    expect(custodianSummary([])).toBe("");
  });
});
