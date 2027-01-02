import { describe, expect, it } from "vitest";
import { parseReceiptId, paymentName, receiptId } from "@/lib/clearline/merchant/receipt";
import { bpsAsPercent, compareSelection, fullyAllocated, openAmount, policiesFromWire, senderNames, soleOpenInvoice, spreadPayment, suggestMatches, suggestionTypeLabel, toleranceSummary, WB_SUGGESTION_ORDER_TEXT, type WbInvoice, type WbPayment } from "@/lib/clearline/merchant/workbench";

// v4 M3b Reconciliation workbench: suggest and compare only, exact amounts, a stated reason whenever it refuses.
const policies = policiesFromWire({ E1: { bps: 0, absMinor: "500", combine: "larger" } });
const pay = (o: Partial<WbPayment> = {}): WbPayment => ({
  key: "tron|TX1|0", entityId: "E1", network: "tron", txHash: "TX1", at: "2026-11-05T03:00:00.000Z", from: "TSender", symbol: "USDT", decimals: 6, baseUnits: "1000000000", finalised: true,
  claimOrderId: "INV-1", paymentId: "PP-1", creditedMinor: "100000", currency: "SGD", exceptionId: null, proposal: null, ...o,
});
const inv = (o: Partial<WbInvoice> = {}): WbInvoice => ({ orderId: "INV-1", entityId: "E1", currency: "SGD", issuedAt: "2026-11-01T00:00:00.000Z", network: "tron", openMinor: "100000", amountMinor: "100000", customer: null, dueOn: null, ...o });

describe("suggested matches", () => {
  it("suggests the invoice whose address was paid, with its band, type and plain reasons", () => {
    const [x] = suggestMatches([pay()], [inv({ orderId: "INV-2" }), inv()], policies);
    expect(x).toMatchObject({ orderId: "INV-1", type: "one_to_one", differenceMinor: "0", band: "High", closeCall: false });
    expect(x.reason).toMatch(/^Paid to the address issued for INV-1\./);
    expect(x.reason).not.toMatch(/%.*match|\d\.\d\d/); // a band, never a made-up score
  });
  it("names an underpayment and an overpayment beyond tolerance", () => {
    expect(suggestMatches([pay({ creditedMinor: "98000" })], [inv()], policies)[0]).toMatchObject({ type: "underpaid", differenceMinor: "-2000" });
    expect(suggestMatches([pay({ creditedMinor: "104000" })], [inv()], policies)[0]).toMatchObject({ type: "overpaid", differenceMinor: "4000" });
    expect(suggestMatches([pay({ creditedMinor: "99500" })], [inv()], policies)[0].type).toBe("one_to_one"); // exactly on the band
  });
  it("says two equal candidates are too close to call", () => {
    const [x] = suggestMatches([pay({ claimOrderId: null })], [inv(), inv({ orderId: "INV-2" })], policies);
    expect(x.closeCall).toBe(true);
    expect(x.reason).toMatch(/too close to call/);
  });
  it("suggests nothing without a recorded credited amount, a policy, a claim, or in another currency or entity", () => {
    for (const p of [pay({ creditedMinor: null }), pay({ entityId: "E9" }), pay({ paymentId: null }), pay({ currency: "USD" }), pay({ proposal: "draft" })]) expect(suggestMatches([p], [inv()], policies)).toEqual([]);
    expect(suggestMatches([pay()], [inv({ entityId: "E2" })], policies)).toEqual([]);
  });
  it("lists exact references first, then amounts within tolerance, then the rest to review (B210)", () => {
    const pays = [
      pay({ key: "k-under", paymentId: "PP-3", claimOrderId: "INV-3", creditedMinor: "98000" }), // reference, but short beyond tolerance
      pay({ key: "k-amount", paymentId: "PP-2", claimOrderId: null, creditedMinor: "70000", from: "TOther" }), // no reference, amount fits INV-2
      pay({ key: "k-ref", paymentId: "PP-1", claimOrderId: "INV-9" }), // paid to the address issued for INV-9
    ];
    const invs = [inv({ orderId: "INV-3" }), inv({ orderId: "INV-2", openMinor: "70000", amountMinor: "70000" }), inv({ orderId: "INV-9" })];
    const out = suggestMatches(pays, invs, policies);
    expect(out.map((x) => [x.key, x.rule])).toEqual([["k-ref", "reference"], ["k-amount", "tolerance"], ["k-under", "review"]]);
    expect(WB_SUGGESTION_ORDER_TEXT).toBe("exact references first, then amounts within your tolerance, then the rest to review");
  });
  it("puts a close call with the ones to review, whatever its band", () => {
    expect(suggestMatches([pay({ claimOrderId: null })], [inv(), inv({ orderId: "INV-2" })], policies)[0].rule).toBe("review");
  });
});

describe("the selection bar", () => {
  it("compares one payment with several invoices exactly and links to the two-person proposal", () => {
    const c = compareSelection(pay({ creditedMinor: "9007199254740993" }), [inv({ openMinor: "9007199254740000" }), inv({ orderId: "INV 2", openMinor: "993" })], policies);
    expect(c).toMatchObject({ ok: true, differenceMinor: "0", href: "/control/merchant/allocations/PP-1?invoice=INV-1&invoice=INV+2" });
  });
  it("says what stays open, and whether it is inside the tolerance", () => {
    expect(compareSelection(pay({ creditedMinor: "98760" }), [inv()], policies)).toMatchObject({ ok: true, type: "underpaid", note: "Outside your tolerance of SGD 5.00: SGD 12.40 stays open." });
    expect(compareSelection(pay({ creditedMinor: "99900" }), [inv()], policies)).toMatchObject({ ok: true, note: "Short SGD 1.00, within your tolerance of SGD 5.00: the invoice counts as paid." });
    expect(compareSelection(pay({ creditedMinor: "100300" }), [inv()], policies)).toMatchObject({ ok: true, note: "Over SGD 3.00, within your tolerance of SGD 5.00: the invoice counts as paid and SGD 3.00 is owed to the customer." });
  });
  it("B209: names the journal draft only for a receipt in the entity's own currency, and never a write-off", () => {
    const r = (creditedMinor: string) => pay({ receipt: true, paymentId: "onchain:tron:TX1:0", creditedMinor });
    const note = (p: WbPayment, cur: string | null) => { const c = compareSelection(p, [inv()], policies, cur); if (!c.ok) throw new Error(c.reason); return c.note; };
    expect(note(r("100300"), "SGD")).toBe("Over SGD 3.00, within your tolerance of SGD 5.00: the invoice counts as paid and SGD 3.00 is owed to the customer. Creates a balanced journal draft: SGD 1,003.00 to the wallet, SGD 1,000.00 off receivables, SGD 3.00 to Customer overpayments.");
    expect(note(r("99900"), "SGD")).toMatch(/Creates a balanced journal draft: SGD 999\.00 to the wallet and off receivables\.$/);
    expect(note(r("100000"), "SGD")).toBe("The amounts are equal. Creates a balanced journal draft: SGD 1,000.00 to the wallet and off receivables.");
    expect(note(r("99900"), "USD")).not.toMatch(/journal/); // another functional currency: that rule is not signed off
    expect(note(pay({ creditedMinor: "99900" }), "SGD")).not.toMatch(/journal/); // a provider payment is booked from the provider's record
    expect(note(r("98760"), "SGD")).not.toMatch(/journal/); // outside the tolerance nothing is said about booking
    for (const c of ["99900", "100300", "100000"]) expect(note(r(c), "SGD")).not.toMatch(/write-off|written off/i);
  });
  it("B342: the bar's short note keeps every amount that decides the match and leaves the journal's lines to the full note", () => {
    const r = (creditedMinor: string) => pay({ receipt: true, paymentId: "onchain:tron:TX1:0", creditedMinor });
    const c = compareSelection(r("100300"), [inv()], policies, "SGD");
    if (!c.ok) throw new Error(c.reason);
    expect(c.short).toBe("Over SGD 3.00, within your tolerance of SGD 5.00: the invoice counts as paid and SGD 3.00 is owed to the customer. Creates a balanced journal draft.");
    expect(c.note.startsWith(c.short.replace(/\.$/, ":"))).toBe(true);
    for (const x of ["98760", "100000"]) { const d = compareSelection(r(x), [inv()], policies, "SGD"); if (!d.ok) throw new Error(d.reason); expect(d.short).toBe(x === "98760" ? d.note : "The amounts are equal. Creates a balanced journal draft."); }
    const prov = compareSelection(pay({ creditedMinor: "99900" }), [inv()], policies, "SGD");
    expect(prov).toMatchObject({ ok: true, short: "Short SGD 1.00, within your tolerance of SGD 5.00: the invoice counts as paid." });
  });
  it("refuses with a reason", () => {
    const no = (p: WbPayment | undefined, i: WbInvoice[]) => { const c = compareSelection(p, i, policies); if (c.ok) throw new Error("expected a refusal"); return c.reason; };
    expect(no(undefined, [])).toMatch(/Pick a payment/);
    expect(no(pay(), [])).toMatch(/pick the invoice/);
    expect(no(pay({ paymentId: null }), [inv()])).toMatch(/exception/);
    expect(no(pay({ creditedMinor: null, currency: null }), [inv()])).toMatch(/no credited amount/);
    expect(no(pay(), [inv({ currency: "USD" })])).toMatch(/credited in SGD/);
    expect(no(pay(), [inv({ entityId: "E2" })])).toMatch(/different entities/);
    expect(no(pay(), [inv({ openMinor: null })])).toMatch(/priced in a token/);
    expect(no(pay({ proposal: "awaiting_approval" }), [inv()])).toMatch(/second person/);
  });
});

describe("a payment no provider record claims (a receipt)", () => {
  const r = (o: Partial<WbPayment> = {}) => pay({ receipt: true, paymentId: "onchain:tron:TX1:0", claimOrderId: null, creditedMinor: null, currency: null, ...o });
  it("without a recorded rate shows no difference, says why, and still opens the proposal", () => {
    expect(compareSelection(r(), [inv()], policies)).toEqual({ ok: false, href: "/control/merchant/allocations/onchain%3Atron%3ATX1%3A0?invoice=INV-1", reason: "No USDT/SGD rate is recorded for this payment, so there is no difference to show. Propose the match and state the rate you use; the approver sees it." });
    expect(suggestMatches([r()], [inv()], policies)).toEqual([]);
  });
  it("at a recorded rate is compared like any payment; in another currency the maker states the rate", () => {
    expect(compareSelection(r({ creditedMinor: "100000", currency: "SGD" }), [inv()], policies)).toMatchObject({ ok: true, differenceMinor: "0" });
    expect(compareSelection(r({ creditedMinor: "100000", currency: "SGD" }), [inv({ currency: "USD" })], policies)).toMatchObject({ ok: false, href: expect.stringContaining("onchain") });
  });
  it("cannot be proposed across currencies or entities, or before it is final", () => {
    for (const [p, i] of [[r(), [inv(), inv({ orderId: "B", currency: "USD" })]], [r(), [inv({ entityId: "E2" })]], [r({ paymentId: null, finalised: false }), [inv()]]] as [WbPayment, WbInvoice[]][]) {
      const c = compareSelection(p, i, policies);
      expect(c.ok).toBe(false);
      expect(c.href).toBeUndefined();
    }
  });
});

it("names a receipt by its transaction and round-trips its ID", () => {
  const ref = { network: "base", txHash: "0x" + "ab".repeat(32), logIndex: 7 };
  expect(parseReceiptId(receiptId(ref))).toEqual(ref);
  expect(paymentName(receiptId(ref))).toBe("transaction 0xabab…abab");
  expect([parseReceiptId("PP-1"), paymentName("PP-1")]).toEqual([null, "PP-1"]);
});

it("a proposal never allocates more than the payment or an invoice's open amount", () => {
  expect(spreadPayment(1500n, [{ orderId: "A", openMinor: 1000n }, { orderId: "B", openMinor: 1000n }, { orderId: "C", openMinor: 5n }])).toEqual([{ orderId: "A", amountMinor: 1000n }, { orderId: "B", amountMinor: 500n }]);
  expect(spreadPayment(5000n, [{ orderId: "A", openMinor: 1000n }])).toEqual([{ orderId: "A", amountMinor: 1000n }]);
});

it("approved allocations close an invoice or use up a payment only within tolerance", () => {
  const p = policies.E1!;
  expect(openAmount(100_000n, "SGD", [], p)).toBe(100_000n);
  expect(openAmount(100_000n, "SGD", [40_000n], p)).toBe(60_000n);
  expect(openAmount(100_000n, "SGD", [99_500n], p)).toBeNull();
  expect(fullyAllocated(100_000n, "SGD", [], p)).toBe(false);
  expect(fullyAllocated(100_000n, "SGD", [60_000n], p)).toBe(false);
  expect(fullyAllocated(100_000n, "SGD", [60_000n, 40_000n], p)).toBe(true);
});

describe("the tolerance in the workbench header (mockup 04)", () => {
  const ents = [{ id: "E1", currency: "USD" as const }, { id: "E2", currency: "SGD" as const }];
  it("says the mockup's words for one policy, exactly from minor units and basis points", () => {
    expect(bpsAsPercent(10)).toBe("0.1%");
    expect(bpsAsPercent(0)).toBe("0%");
    expect(bpsAsPercent(5)).toBe("0.05%");
    expect(bpsAsPercent(250)).toBe("2.5%");
    expect(bpsAsPercent(100)).toBe("1%");
    expect(toleranceSummary({ E1: { bps: 10, absMinor: "250", combine: "larger" } }, ents, null)).toBe("±2.50 USD or 0.1%");
    expect(toleranceSummary({ E1: { bps: 10, absMinor: "123456789012345678901", combine: "larger" } }, ents, "E1")).toBe("±1234567890123456789.01 USD or 0.1%"); // beyond 2^53, exact
  });
  it("says when the smaller of the two applies", () => {
    expect(toleranceSummary({ E1: { bps: 10, absMinor: "250", combine: "smaller" } }, ents, "E1")).toBe("±2.50 USD or 0.1%, whichever is smaller");
  });
  it("shows the chosen entity's policy, or 'set per entity' when they differ, and nothing without a policy", () => {
    const two = { E1: { bps: 10, absMinor: "250", combine: "larger" as const }, E2: { bps: 0, absMinor: "500", combine: "larger" as const } };
    expect(toleranceSummary(two, ents, "E2")).toBe("±5.00 SGD or 0%");
    expect(toleranceSummary(two, ents, null)).toBe("set per entity");
    expect(toleranceSummary({}, ents, null)).toBeNull();
    expect(toleranceSummary(two, ents, "E9")).toBeNull();
  });
});

describe("counterparty names (B206)", () => {
  const paid = [
    { entityId: "E1", network: "base", from: "0xAbC1", customer: "Lumen Retail" },
    { entityId: "E1", network: "base", from: "0xabc1", customer: " Lumen Retail " },
    { entityId: "E1", network: "tron", from: "TTwo", customer: "Orbit Labs" },
    { entityId: "E1", network: "tron", from: "TTwo", customer: "Atlas Freight" },
    { entityId: "E1", network: "tron", from: "TNone", customer: null },
  ];
  const name = senderNames(paid);
  it("names a sender by the one customer it already paid, ignoring the case of an EVM address", () => {
    expect(name({ entityId: "E1", network: "base", from: "0xABC1" })).toBe("Lumen Retail");
  });
  it("gives no name for two customers, no customer, another entity, another chain, a case-changed TRON address or a new sender", () => {
    expect(name({ entityId: "E1", network: "tron", from: "TTwo" })).toBeNull();
    expect(name({ entityId: "E1", network: "tron", from: "TNone" })).toBeNull();
    expect(name({ entityId: "E2", network: "base", from: "0xabc1" })).toBeNull();
    expect(name({ entityId: "E1", network: "ethereum", from: "0xabc1" })).toBeNull();
    expect(name({ entityId: "E1", network: "tron", from: "ttwo" })).toBeNull();
    expect(name({ entityId: null, network: "base", from: "0xabc1" })).toBeNull();
    expect(name({ entityId: "E1", network: "base", from: "0xdef2" })).toBeNull();
  });
});

describe("a short reason for the Reason cell (B305, mockup 04 \"Sender wallet on file · … · half of invoice amount\")", () => {
  it("says the same evidence in a few words joined by ' · ', and keeps the full sentence", () => {
    const [x] = suggestMatches([pay()], [inv()], policies);
    expect(x.short).toBe("Paid to its invoice address · within tolerance · in date window · network as asked");
    expect(x.reason).toMatch(/^Paid to the address issued for INV-1\./);
    expect(x.short.length).toBeLessThan(x.reason.length);
  });
  it("names what speaks against it first (B393), and the part still open", () => {
    expect(suggestMatches([pay({ creditedMinor: "98000" })], [inv()], policies)[0].short).toMatch(/^Outside tolerance · paid to its invoice address · /);
    expect(suggestMatches([pay({ network: "base" })], [inv()], policies)[0].short).toBe("Other network · paid to its invoice address · within tolerance · in date window");
    const [p] = suggestMatches([pay({ creditedMinor: "40000" })], [inv({ amountMinor: "300000", openMinor: "100000", paidParts: 2 })], policies);
    expect(p.short).toMatch(/^SGD 600\.00 stays open · /);
  });
  it("says a close call names both invoices", () => {
    const [x] = suggestMatches([pay({ claimOrderId: null })], [inv(), inv({ orderId: "INV-2" })], policies);
    expect(x.short).toMatch(/^Too close to call · INV-\d or INV-\d$/);
  });
});

describe("a payment that pays part of an invoice (B211, mockup 04 \"Partial 1 of 2\")", () => {
  const partly = inv({ amountMinor: "200000", openMinor: "100000", paidParts: 1 });
  it("says Partial 2 of 2 when it pays the rest of an invoice that already has one approved payment", () => {
    const [x] = suggestMatches([pay()], [partly], policies);
    expect(x).toMatchObject({ type: "one_to_one", rule: "reference", part: { n: 2, final: true } });
    expect(suggestionTypeLabel(x)).toBe("Partial 2 of 2");
    expect(x.reason).toMatch(/^Pays the rest of INV-1 after 1 earlier payment\./);
  });
  it("says Partial 3 while some stays open, and sends it to review", () => {
    const [x] = suggestMatches([pay({ creditedMinor: "40000" })], [inv({ amountMinor: "300000", openMinor: "100000", paidParts: 2 })], policies);
    expect(x).toMatchObject({ type: "underpaid", rule: "review", part: { n: 3, final: false } });
    expect(suggestionTypeLabel(x)).toBe("Partial 3");
    expect(x.reason).toMatch(/^Part 3 of INV-1 after 2 earlier payments; SGD 600\.00 stays open\./);
  });
  it("never calls a first short payment a part: it stays Underpaid", () => {
    const [x] = suggestMatches([pay({ creditedMinor: "50000" })], [inv({ paidParts: 0 })], policies);
    expect(x.part).toBeNull();
    expect(suggestionTypeLabel(x)).toBe("Underpaid");
    expect(suggestionTypeLabel({ type: "one_to_one" })).toBe("1 : 1");
  });
  it("an overpayment on a partly paid invoice is not a part", () => {
    const [x] = suggestMatches([pay({ creditedMinor: "110000" })], [partly], policies);
    expect(x).toMatchObject({ type: "overpaid", part: null });
  });
  it("the selection bar names the part for one picked invoice", () => {
    const c = compareSelection(pay(), [partly], policies);
    expect(c.ok && c.note).toMatch(/^Partial 2 of 2: Pays the rest of INV-1 after 1 earlier payment\. The amounts are equal\./);
    const two = compareSelection(pay(), [partly, inv({ orderId: "INV-2", openMinor: "0", amountMinor: "0" })], policies);
    expect(two.ok && two.note).not.toMatch(/Partial/);
  });
});

// B212 (mockup 04): the selection bar shows "INV-20481 · 2,500.00 USD" for one invoice of known open amount
describe("soleOpenInvoice", () => {
  it("is the one picked invoice with a known open amount, else null", () => {
    expect(soleOpenInvoice([{ openMinor: "250000" }])).toEqual({ openMinor: "250000" });
    expect(soleOpenInvoice([{ openMinor: "0" }])).toEqual({ openMinor: "0" });
    expect(soleOpenInvoice([{ openMinor: null }])).toBeNull(); // priced in a token: no fiat amount to show
    expect(soleOpenInvoice([{ openMinor: "1" }, { openMinor: "2" }])).toBeNull(); // several: the open total says it
    expect(soleOpenInvoice([])).toBeNull();
  });
});
