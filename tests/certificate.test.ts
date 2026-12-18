/** v3 Step 9 (master prompt §3 WOW 5): the certificate says "closed" only when nothing is unexplained. */
import { describe, expect, it } from "vitest";
import { certificateLines, certificateVerdict } from "../src/lib/clearline/exports/certificate";
import type { MonthEndPackModel, PackCheck, PackEvidence, PackException } from "../src/lib/clearline/exports/month-end-pack";

const ev = (orderId: string, decision: string): PackEvidence => ({ orderId, decision, bankEvidence: "bank_line", bankEvidenceLabel: "Bank line", settled: true, chainTransfers: 1, providerRecords: 1, packPath: `payments/${orderId}` });
const ex = (id: string, orderId: string): PackException => ({ id, orderId, ownerRole: "finance", owner: "Ana", reason: "Underpaid by SGD 12.40.", nextStep: "Ask the customer.", openedAt: "2026-11-30T00:00:00Z", ageDays: 3, bucket: "0–7 days" });
const ok: PackCheck = { id: "journals.balanced", description: "Journals balance", left: "SGD 10.00", right: "SGD 10.00", agrees: true };
const model = (evidence: PackEvidence[], exceptions: PackException[] = []) => ({
  month: "2026-11", entity: { id: "ENT-SG-01", name: "Straits Demo Pte Ltd", currency: "SGD", timezone: "Asia/Singapore" },
  postingRules: { signed: false, version: "v3", signedBy: null, signedAt: null }, evidence, exceptions,
}) as unknown as MonthEndPackModel;

describe("certificateVerdict", () => {
  it("closed with unexplained 0 when every payment is decided, no exception is open and every check agrees", () => {
    const v = certificateVerdict(model([ev("INV-1", "matched"), ev("INV-2", "matched_with_difference"), ev("INV-3", "exception")]), [ok]);
    expect(v.closed).toBe(true);
    expect(v.headline).toBe("November 2026 closed for Straits Demo Pte Ltd: 3 payments, unexplained 0.");
    expect(v.counts).toMatchObject({ payments: 3, matchedBySystem: 2, decidedByPerson: 1, undecided: 0, openExceptions: 0, checksFailed: 0 });
    expect(v.ruleSet).toEqual({ postingRulesVersion: "v3", postingRulesSigned: false });
  });
  it("an open exception, a failed check or a payment still for review each block it and are listed", () => {
    const bad: PackCheck = { ...ok, id: "bridges.net.SGD", agrees: false, right: "SGD 9.99" };
    const v = certificateVerdict(model([ev("INV-1", "matched"), ev("INV-2", "exception"), ev("INV-4", "suggested_for_review")], [ex("EX-2", "INV-2")]), [ok, bad]);
    expect(v.closed).toBe(false);
    expect(v.unexplained.map((u) => [u.kind, u.id])).toEqual([["exception", "EX-2"], ["check", "bridges.net.SGD"], ["payment", "INV-4"]]);
    expect(v.headline).toBe("November 2026 is not closed for Straits Demo Pte Ltd: 3 items still unexplained.");
    expect(v.counts).toMatchObject({ undecided: 2, decidedByPerson: 0, checksFailed: 1 });
  });
  it("an open exception's payment is listed once, as the exception", () => {
    const v = certificateVerdict(model([ev("INV-2", "exception")], [ex("EX-2", "INV-2")]), []);
    expect(v.unexplained).toHaveLength(1);
    expect(v.unexplained[0]).toMatchObject({ kind: "exception", id: "EX-2" });
  });
  it("an empty month is closed but says 0 payments, never invents any", () => {
    const v = certificateVerdict(model([]), []);
    expect(v.headline).toBe("November 2026 closed for Straits Demo Pte Ltd: 0 payments, unexplained 0.");
  });
});

describe("certificateLines", () => {
  it("a clean close: headline, counts and the posting-rules state; no unexplained list", () => {
    const l = certificateLines(certificateVerdict(model([ev("INV-1", "matched")]), [ok]));
    expect(l[0]).toBe("November 2026 closed for Straits Demo Pte Ltd: 1 payment, unexplained 0.");
    expect(l[1]).toBe("Payments 1: matched by the system 1 · decided by a person 0 · not decided 0. Open exceptions 0. Pack checks 1 of 1 agree.");
    expect(l[2]).toMatch(/not signed: journals are drafts/);
    expect(l[3]).toBe("Sources loaded: none recorded for this entity.");
    expect(l[4]).toBe("Chain checks run this month: none recorded.");
    expect(l).toHaveLength(5);
  });
  it("lists what is unexplained, capped, and says how many more", () => {
    const exs = Array.from({ length: 4 }, (_, i) => ex(`EX-${i}`, `INV-${i}`));
    const l = certificateLines(certificateVerdict(model(exs.map((e) => ev(e.orderId, "exception")), exs), []), 2);
    expect(l.slice(5)).toEqual(["Still unexplained:", "- Exception EX-0: Underpaid by SGD 12.40. Owner: Ana.", "- Exception EX-1: Underpaid by SGD 12.40. Owner: Ana.", "- and 2 more, listed in the sections below."]);
  });
});

describe("month-end PDF", () => {
  it("still renders with the certificate block first (empty fictional month)", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const { monthEndPdf } = await import("../src/lib/clearline/exports/month-end-pack");
    const m = { ...model([]), label: "SAMPLE DATA", marking: "Fictional", organisation: "Straits Demo", generatedAt: "2026-12-01T00:00:00Z", agesAsOf: "2026-12-01T00:00:00Z",
      bridges: [], receivable: [], exceptionBuckets: [], writeoffs: [], fx: { available: false, reason: "No foreign balances." }, journals: [] } as unknown as MonthEndPackModel;
    const pdf = await monthEndPdf(m, [ok]);
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1);
  });
});

describe("certificateFiles (machine-readable pack)", () => {
  it("certificate.json carries the same verdict and every unexplained item; payments.csv has one row per payment", async () => {
    const { certificateFiles } = await import("../src/lib/clearline/exports/certificate");
    const m = model([ev("INV-1", "matched"), ev("INV-2", "exception"), ev("INV-3", "exception"), ev("INV-4", "suggested_for_review")], [ex("EX-2", "INV-2")]);
    const { certificateJson, paymentsCsv } = certificateFiles(m, [ok]);
    const c = JSON.parse(certificateJson);
    const v = certificateVerdict(m, [ok]);
    expect(c).toMatchObject({ type: "clearline.month-certificate", month: "2026-11", closed: false, headline: v.headline, counts: v.counts, ruleSet: v.ruleSet });
    expect(c.unexplained).toEqual(v.unexplained);
    expect(c.checks).toEqual([{ id: "journals.balanced", agrees: true }]);
    expect(certificateJson).not.toMatch(/generatedAt/);
    const lines = paymentsCsv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(5);
    expect(lines.slice(1).map((l) => l.split(",").slice(0, 3).join(","))).toEqual([
      "INV-1,matched,matched_by_system", "INV-2,exception,open_exception", "INV-3,exception,decided_by_person", "INV-4,suggested_for_review,not_decided"]);
  });
  it("is deterministic and neutralises formula-looking cells", async () => {
    const { certificateFiles } = await import("../src/lib/clearline/exports/certificate");
    const m = model([ev("=HYPERLINK(\"x\")", "matched")]);
    const a = certificateFiles(m, []), b = certificateFiles(m, []);
    expect(a).toEqual(b);
    expect(a.paymentsCsv.split("\r\n")[1].startsWith(`"'=HYPERLINK(""x"")"`)).toBe(true);
  });
});

describe("certificateLinks (Close cockpit)", () => {
  it("links the PDF and the signed pack for the entity and month, escaped, and never hides them", async () => {
    const { certificateLinks } = await import("../src/lib/clearline/exports/certificate");
    const l = certificateLinks("ENT SG/01", "2026-11", 3);
    expect(l.pdf).toBe("/api/control/merchant/exports/month-end?entity=ENT%20SG%2F01&month=2026-11&format=pdf");
    expect(l.signed).toBe("/api/control/merchant/exports/month-end?entity=ENT%20SG%2F01&month=2026-11&format=signed");
    expect(l.hint).toBe('3 invoices are still open or missing data, so the certificate will say "not closed" and list them.');
    expect(certificateLinks("E", "2026-11", 1).hint).toContain("1 invoice is still open");
    expect(certificateLinks("E", "2026-11", 0).hint).toMatch(/^Nothing is open/);
  });
});

describe("certificate sources with freshness", () => {
  it("lists each source with its file count and last load, in the lines and in certificate.json", async () => {
    const { certificateFiles } = await import("../src/lib/clearline/exports/certificate");
    const m = { ...model([ev("INV-1", "matched")]), sources: [{ fileType: "bank_statement", files: 1, lastLoadedAt: "2026-12-01T09:30:00Z" }, { fileType: "orders", files: 2, lastLoadedAt: "2026-12-02T10:00:00Z" }] } as MonthEndPackModel;
    const lines = certificateLines(certificateVerdict(m, [ok]));
    expect(lines).toContain("Sources loaded: bank statement 1 file, last 2026-12-01 09:30 UTC · orders 2 files, last 2026-12-02 10:00 UTC.");
    expect(JSON.parse(certificateFiles(m, [ok]).certificateJson).sources).toEqual(m.sources);
    expect(certificateLines(certificateVerdict(model([]), []))).toContain("Sources loaded: none recorded for this entity.");
  });
});

describe("certificate chain checks", () => {
  it("sums chain checks by purpose with each outcome, and puts them in certificate.json", async () => {
    const { certificateFiles } = await import("../src/lib/clearline/exports/certificate");
    const chainChecks = [{ purpose: "issuer_freeze", status: "ok", count: 12 }, { purpose: "transfers", status: "ok", count: 40 }, { purpose: "transfers", status: "unavailable", count: 2 }];
    const m = { ...model([]), chainChecks } as MonthEndPackModel;
    expect(certificateLines(certificateVerdict(m, []))).toContain("Chain checks run this month: issuer freeze checks 12 (ok 12) · transfer reads 42 (ok 40, unavailable 2).");
    expect(JSON.parse(certificateFiles(m, []).certificateJson).chainChecks).toEqual(chainChecks);
  });
});
