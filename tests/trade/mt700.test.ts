import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { documentTypeOf, documentsRequired, mt700Fields, parseMt700, swiftDate } from "@/lib/trade/mt700";

const SAMPLE = readFileSync(path.resolve(__dirname, "../../samples/trade/wool-world-mt700.txt"), "utf8");
const without = (tag: string) => SAMPLE.split("\n").filter((l, i, all) => {
  // drop the tag line and its continuation lines
  const start = all.findIndex((x) => x.startsWith(`:${tag}:`));
  if (start < 0) return true;
  let end = start + 1;
  while (end < all.length && !/^:\d{2}[A-Z]?:/.test(all[end]) && all[end] !== "-}") end++;
  return i < start || i >= end;
}).join("\n");
const replace = (tag: string, value: string) => SAMPLE.replace(new RegExp(`^:${tag}:.*$`, "m"), `:${tag}:${value}`);

describe("MT700: the fictional Wool World credit", () => {
  const r = parseMt700(SAMPLE);
  it("reads every field Clearline checks", () => {
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.terms).toMatchObject({
      lcNumber: "DB-LC-2026-0471", issueDate: "2026-10-15", currency: "USD", amountMinor: "10000000", tolerancePlusPct: 5, toleranceMinusPct: 5,
      expiryDate: "2027-01-10", expiryPlace: "SYDNEY", latestShipmentDate: "2026-11-15", presentationPeriodDays: 21, portOfLoading: "MELBOURNE", portOfDischarge: "SINGAPORE",
      quantity: "8000", quantityUnit: "KG", partialShipmentsAllowed: false, transhipmentAllowed: false, insuranceCoverPct: 110, tenor: "90 DAYS AFTER SIGHT",
    });
    expect(r.terms!.goodsDescription).toBe("8,000 KG AUSTRALIAN GREASY WOOL, 19 MICRON, CIF SINGAPORE INCOTERMS 2020");
    expect(r.terms!.requiredDocuments.map((d) => d.type)).toEqual(["commercial_invoice", "bill_of_lading", "packing_list", "certificate_of_origin", "insurance_certificate", "inspection_certificate"]);
    expect(r.terms!.requiredDocuments[1].text).toMatch(/^FULL SET OF CLEAN ON BOARD OCEAN BILLS OF LADING MADE OUT TO THE ORDER OF DRAGON BANK/);
  });
  it("reads the parties: applicant, beneficiary (account line skipped), issuing and advising bank", () => {
    const by = Object.fromEntries(r.parties.map((p) => [p.role, p]));
    expect(by.importer).toMatchObject({ name: "COATSRUS PTE LTD", country: "SG" });
    expect(by.exporter).toMatchObject({ name: "WOOL WORLD PTY LTD", country: "AU", address: "1 FICTIONAL STATION ROAD, SYDNEY NSW 2000 AUSTRALIA" });
    expect(by.issuing_bank).toMatchObject({ name: "DRAGON BANK", country: "SG" });
    expect(by.advising_bank).toMatchObject({ name: "KANGAROO NATIONAL BANK", country: "AU" });
  });
  it("notes the fields it shows but does not check", () => {
    expect(r.notes.join("\n")).toMatch(/:71D: is shown but not checked/);
    expect(r.notes.join("\n")).toMatch(/:42D: is shown but not checked/);
  });
  it("reads tag lines without SWIFT blocks too, and CRLF line ends", () => {
    const bare = SAMPLE.slice(SAMPLE.indexOf("{4:") + 3, SAMPLE.indexOf("-}")).replace(/\n/g, "\r\n");
    const b = parseMt700(bare);
    expect(b.ok).toBe(true);
    expect(b.terms!.amountMinor).toBe("10000000");
  });
  it("uses the block 2 receiver as the advising bank when :57a: is absent", () => {
    const b = parseMt700(without("57D"));
    expect(b.parties.find((p) => p.role === "advising_bank")).toMatchObject({ name: "KNBKAU2S", identifier: "KNBKAU2S" });
  });
});

describe("MT700: defaults when optional fields are missing", () => {
  it(":48: missing → 21 days, with a note", () => {
    const r = parseMt700(without("48"));
    expect(r.ok).toBe(true);
    expect(r.terms!.presentationPeriodDays).toBe(21);
    expect(r.notes.join(" ")).toMatch(/within 21 calendar days after shipment and before expiry/);
  });
  it(":39A: missing → no tolerance; :44C: missing → not checked; :43P:/:43T: missing → null", () => {
    const r = parseMt700(without("43T").replace(/^:39A:.*\n/m, "").replace(/^:44C:.*\n/m, "").replace(/^:43P:.*\n/m, ""));
    expect(r.ok).toBe(true);
    expect(r.terms).toMatchObject({ tolerancePlusPct: 0, toleranceMinusPct: 0, latestShipmentDate: null, partialShipmentsAllowed: null, transhipmentAllowed: null });
  });
  it("no cover percentage on the insurance line → 110% with a note", () => {
    const r = parseMt700(SAMPLE.replace("FOR 110 PCT OF THE INVOICE VALUE", "FOR THE INVOICE VALUE PLUS TEN"));
    expect(r.terms!.insuranceCoverPct).toBe(110);
    expect(r.notes.join(" ")).toMatch(/110% of the invoice value is used/);
  });
  it("a stated cover percentage is used", () => {
    expect(parseMt700(SAMPLE.replace("FOR 110 PCT", "FOR 120 PCT")).terms!.insuranceCoverPct).toBe(120);
  });
  it(":46A: items with numbers instead of plus signs", () => {
    expect(documentsRequired("1) SIGNED COMMERCIAL INVOICE\n2) PACKING LIST\nIN 2 COPIES").map((d) => [d.type, d.text])).toEqual([["commercial_invoice", "SIGNED COMMERCIAL INVOICE"], ["packing_list", "PACKING LIST IN 2 COPIES"]]);
    expect(documentTypeOf("BENEFICIARY'S CERTIFICATE")).toBeNull();
    expect(documentTypeOf("INSURANCE POLICY FOR 110 PCT OF THE INVOICE VALUE")).toBe("insurance_certificate");
  });
});

describe("MT700: malformed and missing mandatory fields are refused, nothing guessed", () => {
  it.each([
    ["20", /:20: \(documentary credit number\) is missing/],
    ["32B", /:32B: \(currency and amount\) is missing/],
    ["31D", /:31D: \(date and place of expiry\) is missing/],
    ["50", /:50: \(applicant\) is missing/],
    ["59", /:59: \(beneficiary\) is missing/],
  ])("missing :%s:", (tag, re) => {
    const r = parseMt700(without(tag));
    expect(r.ok).toBe(false);
    expect(r.terms).toBeNull();
    expect(r.errors.join("\n")).toMatch(re);
  });
  it.each([
    ["32B", "USD100.000,00", /not a currency code followed by an amount|SWIFT amount/],
    ["32B", "USD100000,001", /more decimals than USD allows/],
    ["32B", "XYZ100,00", /currency XYZ is not supported/],
    ["32B", "USD0,00", /more than zero/],
    ["39A", "5 PCT", /not a tolerance like 05\/05/],
    ["31D", "271340SYDNEY", /does not start with a date/],
    ["44C", "26-11-15", /:44C: .* is not a date/],
    ["48", "TWENTY ONE DAYS", /does not start with a number of days/],
    ["43P", "MAYBE", /:43P: "MAYBE" is not ALLOWED/],
  ])(":%s: %s", (tag, value, re) => {
    const r = parseMt700(replace(tag, value));
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(re);
  });
  it("empty, binary, oversized, another message type, an unclosed block 4, a duplicated tag", () => {
    expect(parseMt700("").errors).toEqual(["The file is empty."]);
    expect(parseMt700(new Uint8Array([0xff, 0xfe, 0x00, 0x41])).errors[0]).toMatch(/not text/);
    expect(parseMt700("x".repeat(70_000)).errors[0]).toMatch(/larger than 64 KB/);
    expect(parseMt700("hello\nworld").errors[0]).toMatch(/No SWIFT fields/);
    expect(parseMt700(SAMPLE.replace("I700", "I103")).errors.join(" ")).toMatch(/not an MT700/);
    expect(parseMt700(SAMPLE.replace("\n-}", "\n")).errors.join(" ")).toMatch(/Block 4 is not closed/);
    expect(parseMt700(SAMPLE.replace(":49:WITHOUT", ":20:DB-LC-OTHER")).errors.join(" ")).toMatch(/:20: appears twice/);
  });
  it("swiftDate refuses impossible dates", () => {
    expect(swiftDate("260230")).toBeNull();
    expect(swiftDate("261115")).toBe("2026-11-15");
    expect(mt700Fields(":20:A\ncontinued").fields["20"]).toBe("A\ncontinued");
  });
});
