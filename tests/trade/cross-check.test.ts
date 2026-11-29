import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addDays, crossCheck } from "@/lib/trade/cross-check";
import { structuredFields } from "@/lib/trade/document-file";
import { parseMt700 } from "@/lib/trade/mt700";
import { displayTradeAmount, parseTradeAmount, percentOfCeil, toleranceWindow } from "@/lib/trade/money";
import { paidStatus } from "@/lib/trade/paid";
import type { DocumentType, LcTerms, PresentedDocument } from "@/lib/trade/types";

const DIR = path.resolve(__dirname, "../../samples/trade");
const mt = parseMt700(readFileSync(path.join(DIR, "wool-world-mt700.txt")));
const terms = mt.terms!;
const party = (role: string) => mt.parties.find((p) => p.role === role)!.name;
const presentations = JSON.parse(readFileSync(path.join(DIR, "presentations.json"), "utf8"));

function set(name: "clean" | "planted"): PresentedDocument[] {
  return readdirSync(path.join(DIR, name)).map((f) => {
    const bytes = readFileSync(path.join(DIR, name, f));
    const type = JSON.parse(bytes.toString("utf8")).type as DocumentType;
    return { type, fields: structuredFields(bytes, type)! };
  });
}
const run = (docs: PresentedDocument[], presentationDate: string | null, t: LcTerms = terms) => crossCheck({ terms: t, documents: docs, presentationDate, applicant: party("importer"), beneficiary: party("exporter") });
const edit = (docs: PresentedDocument[], type: DocumentType, f: Record<string, string>) => docs.map((d) => (d.type === type ? { ...d, fields: { ...d.fields, ...f } } : d));

describe("the fictional Wool World trade", () => {
  it("the CLEAN set has zero findings", () => {
    expect(run(set("clean"), presentations.clean.presentationDate)).toEqual([]);
  });
  it("the PLANTED set has exactly the three planted possible discrepancies", () => {
    const f = run(set("planted"), presentations.planted.presentationDate);
    expect(f.map((x) => x.code).sort()).toEqual(["INVOICE_OVER_TOLERANCE", "LATE_SHIPMENT", "PORT_OF_DISCHARGE_MISMATCH"]);
    expect(presentations.planted.expectedFindings.sort()).toEqual(f.map((x) => x.code).sort());
    const by = Object.fromEntries(f.map((x) => [x.code, x]));
    expect(by.LATE_SHIPMENT).toMatchObject({ severity: "high", a: { source: "lc", field: "latestShipmentDate", value: "2026-11-15" }, b: { source: "bill_of_lading", field: "onBoardDate", value: "2026-11-18" } });
    expect(by.INVOICE_OVER_TOLERANCE).toMatchObject({ a: { source: "lc", field: "amount", value: "100,000.00 USD (at most 105,000.00 USD)" }, b: { source: "commercial_invoice", field: "amount", value: "112,000.00 USD" } });
    expect(by.PORT_OF_DISCHARGE_MISMATCH).toMatchObject({ a: { source: "lc", value: "SINGAPORE" }, b: { source: "bill_of_lading", field: "portOfDischarge", value: "Port Klang" } });
    for (const x of f) expect(x.message.length).toBeGreaterThan(20);
  });
});

describe("presentation period: 21 calendar days after shipment and before expiry by default", () => {
  const noPeriod = { ...terms, presentationPeriodDays: 21 };
  it("day 21 is in time, day 22 is late", () => {
    expect(addDays("2026-11-10", 21)).toBe("2026-12-01");
    expect(run(set("clean"), "2026-12-01", noPeriod)).toEqual([]);
    expect(run(set("clean"), "2026-12-02", noPeriod).map((x) => x.code)).toEqual(["LATE_PRESENTATION"]);
  });
  it("the MT700 without :48: gets 21 days", () => {
    const t = parseMt700(readFileSync(path.join(DIR, "wool-world-mt700.txt"), "utf8").replace(/^:48:.*\n/m, "")).terms!;
    expect(t.presentationPeriodDays).toBe(21);
    expect(run(set("clean"), "2026-12-02", t)[0]).toMatchObject({ code: "LATE_PRESENTATION", a: { label: "Presentation period (21 days by default)", value: "21 days after 2026-11-10: by 2026-12-01" }, b: { value: "2026-12-02" } });
  });
  it("a credit's own period is used; after expiry is a finding even within the period", () => {
    expect(run(set("clean"), "2026-11-25", { ...terms, presentationPeriodDays: 10 }).map((x) => x.code)).toEqual(["LATE_PRESENTATION"]);
    expect(run(set("clean"), "2026-11-25", { ...terms, expiryDate: "2026-11-20" }).map((x) => x.code)).toEqual(["PRESENTED_AFTER_EXPIRY"]);
  });
  it("leap years and month ends are calendar days", () => {
    expect(addDays("2028-02-20", 21)).toBe("2028-03-12");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("no presentation date: the period is not checked", () => {
    expect(run(set("clean"), null)).toEqual([]);
  });
});

describe("each check on its own", () => {
  const clean = set("clean");
  const codes = (docs: PresentedDocument[], t: LcTerms = terms) => run(docs, "2026-11-25", t).map((x) => x.code);
  it("amount: exactly at +5% is within tolerance, a cent more is not; currency", () => {
    expect(codes(edit(edit(edit(clean, "commercial_invoice", { amount: "105000.00" }), "bill_of_exchange", { amount: "105000.00" }), "insurance_certificate", { insuredAmount: "115500.00" }))).toEqual([]);
    expect(codes(edit(edit(edit(clean, "commercial_invoice", { amount: "105000.01" }), "bill_of_exchange", { amount: "105000.01" }), "insurance_certificate", { insuredAmount: "115500.02" }))).toEqual(["INVOICE_OVER_TOLERANCE"]);
    expect(codes(edit(clean, "commercial_invoice", { currency: "AUD" }))).toContain("INVOICE_CURRENCY_MISMATCH");
    expect(codes(edit(edit(clean, "commercial_invoice", { amount: "90000.00" }), "bill_of_exchange", { amount: "90000.00" }))).toEqual(["INVOICE_UNDER_TOLERANCE"]);
  });
  it("quantities: documents against the invoice, the invoice against the credit (5%)", () => {
    expect(codes(edit(clean, "packing_list", { quantity: "7,900" }))).toEqual(["QUANTITY_MISMATCH"]);
    const both = (q: string) => ["commercial_invoice", "bill_of_lading", "packing_list", "certificate_of_origin", "inspection_certificate"].reduce((d, t) => edit(d, t as DocumentType, { quantity: q }), clean);
    expect(codes(both("8400"))).toEqual([]);
    expect(codes(both("8401"))).toEqual(["INVOICE_QUANTITY_MISMATCH"]);
  });
  it("goods descriptions", () => {
    expect(codes(edit(clean, "commercial_invoice", { goodsDescription: "8,000 KG AUSTRALIAN WOOL, 19 MICRON, CIF SINGAPORE" }))).toEqual(["INVOICE_GOODS_MISMATCH"]);
    expect(codes(edit(clean, "packing_list", { goodsDescription: "Cotton yarn" }))).toEqual(["GOODS_DESCRIPTION_CONFLICT"]);
  });
  it("ports, transhipment, no on-board date", () => {
    expect(codes(edit(clean, "bill_of_lading", { portOfLoading: "Fremantle" }))).toEqual(["PORT_OF_LOADING_MISMATCH"]);
    expect(codes(edit(clean, "bill_of_lading", { portOfDischarge: "singapore." }))).toEqual([]);
    expect(codes(edit(clean, "bill_of_lading", { portOfTranshipment: "Port Klang" }))).toEqual(["TRANSHIPMENT_NOT_ALLOWED"]);
    expect(codes(edit(clean, "bill_of_lading", { onBoardDate: "" }))).toEqual(["BL_NO_ON_BOARD_DATE"]);
  });
  it("insurance: 110% of the invoice, in the credit's currency, not dated after shipment", () => {
    expect(percentOfCeil(10000000n, 110)).toBe(11000000n);
    expect(codes(edit(clean, "insurance_certificate", { insuredAmount: "109999.99" }))).toEqual(["INSURANCE_UNDER_COVER"]);
    expect(codes(edit(clean, "insurance_certificate", { currency: "AUD" }))).toEqual(["INSURANCE_CURRENCY_MISMATCH"]);
    expect(codes(edit(clean, "insurance_certificate", { issueDate: "2026-11-11" }))).toEqual(["INSURANCE_AFTER_SHIPMENT"]);
    expect(codes(clean, { ...terms, insuranceCoverPct: 120 })).toEqual(["INSURANCE_UNDER_COVER"]);
  });
  it("parties and the draft", () => {
    expect(codes(edit(clean, "commercial_invoice", { seller: "Wool World Pty. Limited" }))).toEqual([]);
    expect(codes(edit(clean, "commercial_invoice", { seller: "Wool Planet Pty Ltd" }))).toEqual(["INVOICE_SELLER_NOT_BENEFICIARY"]);
    expect(codes(edit(clean, "commercial_invoice", { buyer: "Coats R Us Ltd" }))).toEqual(["INVOICE_BUYER_NOT_APPLICANT"]);
    expect(codes(edit(clean, "bill_of_exchange", { amount: "99000.00" }))).toEqual(["DRAFT_AMOUNT_MISMATCH"]);
    expect(codes(edit(clean, "bill_of_exchange", { tenor: "At sight" }))).toEqual(["DRAFT_TENOR_MISMATCH"]);
    expect(codes(edit(clean, "certificate_of_origin", { exporter: "Fictional Wool Traders" }))).toEqual(["ORIGIN_EXPORTER_MISMATCH"]);
  });
  it("a required document not uploaded", () => {
    expect(codes(clean.filter((d) => d.type !== "packing_list"))).toEqual(["DOCUMENT_MISSING"]);
  });
});

describe("exact money", () => {
  it("parses without rounding and refuses extra decimals", () => {
    expect(parseTradeAmount("100,000.00", "USD")).toBe(10000000n);
    expect(parseTradeAmount("100000,5", "USD", { swift: true })).toBe(10000050n);
    expect(() => parseTradeAmount("1.005", "USD")).toThrow(/nothing is rounded/);
    expect(parseTradeAmount("1000", "JPY")).toBe(1000n);
    expect(displayTradeAmount(10500000n, "USD")).toBe("105,000.00 USD");
  });
  it("tolerance window rounds inward", () => {
    expect(toleranceWindow(10000000n, 5, 5)).toEqual({ min: 9500000n, max: 10500000n });
    expect(toleranceWindow(333n, 10, 10)).toEqual({ min: 300n, max: 366n });
  });
  it("paid status: unpaid, partly paid, paid within tolerance, overpaid; other currencies not counted", () => {
    const l = (amountMinor: bigint, currency = "USD", countable = true) => ({ ref: "x", currency, amountMinor, countable, reason: null });
    expect(paidStatus(10000000n, "USD", 5, 5, []).state).toBe("unpaid");
    expect(paidStatus(10000000n, "USD", 5, 5, [l(5000000n)])).toMatchObject({ state: "partly_paid", outstanding: 4500000n });
    expect(paidStatus(10000000n, "USD", 5, 5, [l(5000000n), l(4500000n)]).state).toBe("paid");
    expect(paidStatus(10000000n, "USD", 5, 5, [l(10500001n)]).state).toBe("overpaid");
    const s = paidStatus(10000000n, "USD", 5, 5, [l(10000000n, "SGD"), { ref: "tx", currency: "USDC", amountMinor: null, countable: false, reason: "token units" }]);
    expect(s.state).toBe("unpaid");
    expect(s.notCounted).toHaveLength(2);
  });
});
