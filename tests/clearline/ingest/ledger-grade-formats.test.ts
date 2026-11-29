/**
 * v1/ledger-grade part 1: standard bank files read with no column mapping. For each of camt.053, camt.054, MT940 and
 * MT942: a valid file, a malformed one (a plain-English refusal, nothing returned), duplicates (the same file again,
 * and the same transaction in an overlapping file), several currencies and accounts, and reversed entries. Plus the
 * structured :86: codes, the remittance and end-to-end ids, the upload's account selection, and reference-first
 * matching on the structured ids in the batch bridge. Every bank, account and reference is fictional.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IngestError, parseCamt053, parseCamt054, parseMt940, parseMt942, readInfo86, sniffFile, type BankLine, type BankParseResult } from "@/lib/clearline/ingest";
import { fingerprintValues, statementRowValues, statementsForAccount } from "@/lib/clearline/bank-accounts";
import { reconcile } from "@/lib/clearline/merchant";
import { structuredRefs } from "@/lib/clearline/merchant/bridge";
import { SG, engineInput } from "../../control/upload-scenarios";

const enc = (s: string) => new TextEncoder().encode(s);
const sample = (name: string) => new Uint8Array(readFileSync(join(__dirname, "..", "..", "..", "samples", name)));
/** The refusal's code and message (the test fails if the reader returns or throws anything else). */
function refusal(f: () => unknown): { code: string; message: string } {
  try { f(); } catch (e) { if (e instanceof IngestError) return { code: e.code, message: e.message }; throw e; }
  throw new Error("expected the file to be refused");
}
/** What an upload fingerprints for a line (the duplicate check): its row values without the matching-only ones. */
const fingerprint = (l: BankLine) => JSON.stringify(fingerprintValues(statementRowValues(l)), (_k, v) => (typeof v === "bigint" ? v.toString() : v));

// ---------- MT942 ----------

const MT942 = (o: { c90?: string; d90?: string; floor?: string; envelope?: boolean; extra?: string[] } = {}) => [
  ...(o.envelope === false ? [] : ["{1:F01FICTXX00AXXX0000000000}{2:I942FICTXX00XXXXN}{4:"]),
  ":20:FICT-INT-0001",
  ":25:XX00FICT00000001",
  ":28C:00009/001",
  `:34F:${o.floor ?? "SGD0,00"}`,
  ":13D:2611091800+0800",
  ":61:2611091109C4008,16NTRFNONREF//FICTBK-1",
  ":86:/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102",
  "/ORDP//FICTIONAL PAY PROVIDER",
  ":61:2611091109D12,00NCHGNONREF//FICTBK-2",
  ":86:/EREF/NOTPROVIDED/REMI/USTD//BANK FEE NOV",
  ":61:2611091109RC100,00NTRFREV-77//FICTBK-3",
  ":86:REVERSAL OF FICTBK-0",
  ...(o.extra ?? []),
  `:90D:${o.d90 ?? "2SGD112,00"}`,
  `:90C:${o.c90 ?? "1SGD4008,16"}`,
  ":86:INTERIM REPORT (FICTIONAL)",
  ...(o.envelope === false ? [] : ["-}"]),
].join("\r\n");

describe("MT942 interim transaction report", () => {
  it("is detected by content (with or without a SWIFT envelope) and never read as an MT940", () => {
    expect(sniffFile(enc(MT942()), "report.sta").kind).toBe("mt942");
    expect(sniffFile(enc(MT942({ envelope: false })), "report.txt")).toMatchObject({ kind: "mt942", warnings: [] });
    expect(sniffFile(enc(MT942()), "report.942").warnings).toEqual([]);
    expect(refusal(() => parseMt940(MT942())).code).toBe("invalid_mt940"); // no :60F:
  });

  it("reads the entries with no column mapping: currency from :34F:, end-to-end id and structured reference from :86:", () => {
    const r = parseMt942(enc(MT942()));
    expect(r.sourceFormat).toBe("mt942");
    expect(r.statements).toEqual([expect.objectContaining({ sourceFormat: "mt942", account: "XX00FICT00000001", currency: "SGD", statementId: "FICT-INT-0001", sequence: "00009/001" })]);
    expect(r.statements[0].opening).toBeUndefined();
    expect(r.statements[0].balanced).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).toEqual(["interim_report"]);
    expect(r.lines[0]).toEqual({
      lineId: "mt942|XX00FICT00000001|2026-11-09|C|400816|FICTBK-1|0", account: "XX00FICT00000001", currency: "SGD", valueDate: "2026-11-09", bookingDate: "2026-11-09",
      direction: "credit", amountMinor: 400816n, reference: "/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102 /ORDP//FICTIONAL PAY PROVIDER",
      narrative: "/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102 /ORDP//FICTIONAL PAY PROVIDER", bankReference: "FICTBK-1",
      endToEndId: "B-SG-1102", remittanceRef: "RF18B-SG-1102", sourceFormat: "mt942", sourceRow: 7,
    });
    // NOTPROVIDED is no end-to-end id; USTD remittance is free text (no structured reference)
    expect(r.lines[1]).toMatchObject({ direction: "debit", amountMinor: 1200n });
    expect(r.lines[1].endToEndId).toBeUndefined();
    expect(r.lines[1].remittanceRef).toBeUndefined();
  });

  it("a reversed entry (RC) is a debit flagged as a reversal, and counts in the debit total", () => {
    const l = parseMt942(MT942()).lines[2];
    expect(l).toMatchObject({ direction: "debit", amountMinor: 10000n, reversal: true, reference: "REV-77" });
  });

  it("is refused whole, in plain English, when its own totals disagree or are missing", () => {
    const count = refusal(() => parseMt942(MT942({ c90: "2SGD4008,16" })));
    expect(count.code).toBe("invalid_mt942");
    expect(count.message).toBe("Line 15: the report states 2 credits totalling 4008.16 SGD (:90C:), but it holds 1 totalling 4008.16 SGD. The file is incomplete or was changed; nothing was imported. Ask the bank for it again.");
    expect(refusal(() => parseMt942(MT942({ d90: "2SGD111,00" }))).message).toMatch(/states 2 debits totalling 111\.00 SGD.*holds 2 totalling 112\.00 SGD/);
    // an entry dropped from the middle (a truncated transfer) is caught by the totals
    expect(refusal(() => parseMt942(MT942().replace(/:61:2611091109D12,00[^\n]*\r\n:86:[^\n]*\r\n/, ""))).code).toBe("invalid_mt942");
    expect(refusal(() => parseMt942(MT942().replace(/:90C:[^\r]*\r\n/, ""))).message).toMatch(/has no :90C: total of credits, so it cannot be checked as complete/);
    expect(refusal(() => parseMt942(MT942().replace(/:34F:[^\r]*\r\n/, ""))).message).toMatch(/has no :34F: floor limit, so its currency is unknown/);
    expect(refusal(() => parseMt942(MT942({ floor: "SGD", extra: [] }))).message).toMatch(/is not in the form SGD0,00/);
    expect(refusal(() => parseMt942(MT942({ c90: "1USD4008,16" }))).message).toMatch(/is in USD but the report is in SGD/);
    expect(refusal(() => parseMt942(MT942().replace("C4008,16NTRF", "X4008,16NTRF"))).message).toMatch(/is not in the MT942 format/);
    expect(refusal(() => parseMt942(":25:NOTHING\r\n")).message).toBe("No MT942 report found: the file has no :20: field.");
  });

  it("several reports and currencies in one file: each line keeps its report's currency", () => {
    const usd = [":20:FICT-INT-USD", ":25:XX00FICT00000002", ":34F:USDD0,00", ":34F:USDC0,00", ":61:261109C250,00NTRFNW-1", ":90D:0USD0,", ":90C:1USD250,00"].join("\r\n");
    const r = parseMt942(MT942({ envelope: false }) + "\r\n" + usd);
    expect(r.statements.map((s) => [s.account, s.currency, s.lines.length])).toEqual([["XX00FICT00000001", "SGD", 3], ["XX00FICT00000002", "USD", 1]]);
    expect(r.lines.map((l) => l.currency)).toEqual(["SGD", "SGD", "SGD", "USD"]);
    expect(refusal(() => parseMt942(usd.replace(":34F:USDC0,00", ":34F:SGDC0,00"))).message).toMatch(/floor limits are in different currencies \(USD, SGD\)/);
  });

  it("duplicates: the same report gives the same lines; the same transaction in the final MT940 fingerprints the same", () => {
    expect(parseMt942(enc(MT942()))).toEqual(parseMt942(enc(MT942())));
    const mt940 = [":20:FICT-STMT-1109", ":25:XX00FICT00000001", ":28C:00010/001", ":60F:C261108SGD1000,00",
      ":61:2611091109C4008,16NTRFNONREF//FICTBK-1", ":86:/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102", "/ORDP//FICTIONAL PAY PROVIDER",
      ":61:2611091109D12,00NCHGNONREF//FICTBK-2", ":86:/EREF/NOTPROVIDED/REMI/USTD//BANK FEE NOV", ":62F:C261109SGD4996,16"].join("\r\n");
    const final = parseMt940(mt940).lines, interim = parseMt942(MT942()).lines;
    expect(final.map(fingerprint)).toEqual(interim.slice(0, 2).map(fingerprint));
    expect(final[0].lineId).not.toBe(interim[0].lineId); // the parser's own id names the format; the upload's fingerprint does not
  });
});

// ---------- MT940 ----------

describe("MT940 :86: structured codes and reversals", () => {
  const stmt = (l86: string[], mark = "C") => [":20:FICT-S", ":25:XX00FICT00000001", ":60F:C261101SGD0,00", `:61:261102${mark}10,00NTRFNONREF//FICTBK-9`, ...l86,
    `:62F:${mark === "C" || mark === "RD" ? "C" : "D"}261102SGD10,00`].join("\n");

  it("SWIFT-style codes: /EREF/ is the end-to-end id, /REMI/STRD/ and /RFRF/ the structured reference; values wrap across lines", () => {
    expect(readInfo86("/EREF/E2E-77/REMI/STRD/CUR/RF18539007547034/ORDP//WOOL WORLD PTY LTD")).toEqual({ endToEndId: "E2E-77", remittanceRef: "RF18539007547034" });
    expect(readInfo86("/EREF/E2E-7\n7/RFRF/RF1853900\n7547034/")).toEqual({ endToEndId: "E2E-77", remittanceRef: "RF18539007547034" });
    expect(readInfo86("/EREF/NONREF/REMI/USTD//INVOICE 1001")).toEqual({});
    expect(readInfo86("/EREF/NOTPROVIDED/")).toEqual({});
    expect(readInfo86("Settlement for order INV-1001")).toEqual({});
  });

  it("?20–?29 subfields: EREF+ and KREF+, wrapped across subfields and lines; SVWZ+ stays free text", () => {
    expect(readInfo86("166?00GUTSCHRIFT?20EREF+B-SG-11?2102?22KREF+COATS-INV-7?23SVWZ+RE 1001?32COATSRUS PTE LTD")).toEqual({ endToEndId: "B-SG-1102", remittanceRef: "COATS-INV-7" });
    expect(readInfo86("166?00GUTSCHRIFT?20EREF+NOTPROVIDED?21\nSVWZ+DRAGON BANK FEE")).toEqual({});
  });

  it("carries the ids into the line; the reference and narrative are read exactly as before", () => {
    const l = parseMt940(stmt([":86:/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102"])).lines[0];
    expect(l).toMatchObject({ reference: "/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102", narrative: "/EREF/B-SG-1102/REMI/STRD/CUR/RF18B-SG-1102", endToEndId: "B-SG-1102", remittanceRef: "RF18B-SG-1102" });
    expect(l.reversal).toBeUndefined();
  });

  it("RD and RC are flagged as reversals (RD a credit, RC a debit)", () => {
    expect(parseMt940(stmt([":86:REVERSAL"], "RD")).lines[0]).toMatchObject({ direction: "credit", reversal: true });
    expect(parseMt940(stmt([":86:REVERSAL"], "RC")).lines[0]).toMatchObject({ direction: "debit", reversal: true });
  });

  it("malformed: a broken :61: is refused with its line, in plain English", () => {
    expect(refusal(() => parseMt940(stmt([]).replace("C10,00NTRF", "C10.00NTRF")))).toEqual({ code: "invalid_mt940", message: 'Line 4: the :61: statement line "261102C10.00NTRFNONREF//FICTBK-9" is not in the MT940 format.' });
  });

  it("several statements in several currencies: each line keeps its statement's currency; a re-read gives the same ids", () => {
    const usd = [":20:FICT-U", ":25:XX00FICT00000002", ":60F:C261101USD0,00", ":61:261102C5,00NTRFNW-1", ":62F:C261102USD5,00"].join("\n");
    const text = stmt([":86:/EREF/E2E-1"]) + "\n" + usd;
    const r = parseMt940(text);
    expect(r.statements.map((s) => [s.currency, s.balanced])).toEqual([["SGD", true], ["USD", true]]);
    expect(r.lines.map((l) => [l.currency, l.endToEndId])).toEqual([["SGD", "E2E-1"], ["USD", undefined]]);
    expect(parseMt940(text).lines.map((l) => l.lineId)).toEqual(r.lines.map((l) => l.lineId));
  });
});

// ---------- camt.053 / camt.054 ----------

const ntry = (o: { amt?: string; ccy?: string; ind?: string; rvsl?: boolean; e2e?: string[]; ustrd?: string; strd?: string; docs?: string[]; ref?: string; date?: string } = {}) =>
  `<Ntry><Amt Ccy="${o.ccy ?? "SGD"}">${o.amt ?? "4008.16"}</Amt><CdtDbtInd>${o.ind ?? "CRDT"}</CdtDbtInd>${o.rvsl ? "<RvslInd>true</RvslInd>" : ""}<Sts><Cd>BOOK</Cd></Sts>
   <ValDt><Dt>${o.date ?? "2026-11-03"}</Dt></ValDt><AcctSvcrRef>${o.ref ?? "FICTBK-1"}</AcctSvcrRef><NtryDtls>${(o.e2e ?? ["B-SG-1102"]).map((e, i) => `<TxDtls><Refs><EndToEndId>${e}</EndToEndId></Refs>
   <RmtInf>${i === 0 && o.ustrd ? `<Ustrd>${o.ustrd}</Ustrd>` : ""}${i === 0 && o.strd ? `<Strd><CdtrRefInf><Tp><CdOrPrtry><Cd>SCOR</Cd></CdOrPrtry></Tp><Ref>${o.strd}</Ref></CdtrRefInf></Strd>` : ""}${i === 0 && o.docs ? `<Strd>${o.docs.map((d) => `<RfrdDocInf><Nb>${d}</Nb></RfrdDocInf>`).join("")}</Strd>` : ""}</RmtInf></TxDtls>`).join("")}</NtryDtls></Ntry>`;
const stmt053 = (account: string, ccy: string, entries: string[], bal?: [string, string]) => `<Stmt><Id>FICT-${account}</Id><Acct><Id><IBAN>${account}</IBAN></Id><Ccy>${ccy}</Ccy></Acct>
  ${bal ? `<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${bal[0]}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-01</Dt></Dt></Bal><Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${bal[1]}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-04</Dt></Dt></Bal>` : ""}
  ${entries.join("\n")}</Stmt>`;
const camt053 = (...stmts: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><GrpHdr><MsgId>FICT-053</MsgId></GrpHdr>${stmts.join("")}</BkToCstmrStmt></Document>`;
const camt054 = (account: string, entries: string[], second?: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.02"><BkToCstmrDbtCdtNtfctn><GrpHdr><MsgId>FICT-054</MsgId></GrpHdr>
<Ntfctn><Id>FICT-N-1</Id><Acct><Id><IBAN>${account}</IBAN></Id><Ccy>SGD</Ccy></Acct>${entries.join("\n")}</Ntfctn>${second ? `<Ntfctn><Id>FICT-N-2</Id><Acct><Id><IBAN>${second}</IBAN></Id><Ccy>SGD</Ccy></Acct>${entries.join("")}</Ntfctn>` : ""}
</BkToCstmrDbtCdtNtfctn></Document>`;

describe.each([
  ["camt.053", (entries: string[]) => parseCamt053(camt053(stmt053("XX00FICT00000001", "SGD", entries)))],
  ["camt.054", (entries: string[]) => parseCamt054(camt054("XX00FICT00000001", entries))],
] as const)("%s remittance and end-to-end ids", (_name, parse: (entries: string[]) => BankParseResult) => {
  it("reads Refs/EndToEndId and RmtInf/Strd/CdtrRefInf/Ref; Ustrd stays the narrative", () => {
    const [l] = parse([ntry({ ustrd: "FICTIONAL PAY PROVIDER SETTLEMENT", strd: "RF18B-SG-1102" })]).lines;
    expect(l).toMatchObject({ reference: "B-SG-1102", narrative: "FICTIONAL PAY PROVIDER SETTLEMENT", endToEndId: "B-SG-1102", remittanceRef: "RF18B-SG-1102" });
  });

  it("without a creditor reference, the referred document numbers; several transactions are joined; NOTPROVIDED is none", () => {
    const [l] = parse([ntry({ e2e: ["E2E-1", "NOTPROVIDED", "E2E-2"], docs: ["INV-1001", "INV-1002"] })]).lines;
    expect(l).toMatchObject({ endToEndId: "E2E-1; E2E-2", remittanceRef: "INV-1001; INV-1002" });
    const [none] = parse([ntry({ e2e: ["NOTPROVIDED"], ustrd: "BANK FEE" })]).lines;
    expect(none.endToEndId).toBeUndefined();
    expect(none.remittanceRef).toBeUndefined();
  });

  it("a reversed entry (RvslInd) keeps its stated direction and is flagged", () => {
    expect(parse([ntry({ ind: "DBIT", rvsl: true, ref: "FICTBK-R" })]).lines[0]).toMatchObject({ direction: "debit", reversal: true });
  });

  it("an entry in another currency than the account is read in its own currency, with a warning (the upload rejects that row)", () => {
    const r = parse([ntry(), ntry({ ccy: "USD", amt: "250.00", ref: "FICTBK-U", e2e: ["NW-1"] })]);
    expect(r.lines.map((l) => [l.currency, l.amountMinor])).toEqual([["SGD", 400816n], ["USD", 25000n]]);
    expect(r.warnings.find((w) => w.code === "entry_currency_differs")?.message).toBe("Entry 2 is in USD, but the account is in SGD.");
  });

  it("duplicates: the same file gives the same lines and ids", () => {
    expect(parse([ntry(), ntry()])).toEqual(parse([ntry(), ntry()]));
    expect(parse([ntry(), ntry()]).lines.map((l) => l.lineId.slice(-2))).toEqual(["|0", "|1"]);
  });

  it("malformed: refused in plain English, nothing returned", () => {
    const r = refusal(() => parse([ntry().replace("</Amt>", "")]));
    expect(r.code).toMatch(/^invalid_camt05[34]$/);
    expect(r.message).toMatch(/^The file is not well-formed XML \(line \d+: /);
    expect(refusal(() => parse([ntry({ ind: "CREDIT" })])).message).toBe("Entry 1: CdtDbtInd must be CRDT or DBIT.");
  });
});

describe("camt.053 and camt.054 together", () => {
  it("camt.053: several statements, accounts and currencies in one file, each balanced on its own", () => {
    const r = parseCamt053(camt053(stmt053("XX00FICT00000001", "SGD", [ntry()], ["0.00", "4008.16"]), stmt053("XX00FICT00000002", "USD", [ntry({ ccy: "USD", amt: "250.00", ref: "FICTBK-U", e2e: ["NW-1"] })], ["10.00", "260.00"])));
    expect(r.statements.map((s) => [s.account, s.currency, s.balanced, s.lines.length])).toEqual([["XX00FICT00000001", "SGD", true, 1], ["XX00FICT00000002", "USD", true, 1]]);
    expect(r.warnings).toEqual([]);
  });

  it("camt.054: a notification naming two accounts is refused (one upload, one account)", () => {
    expect(refusal(() => parseCamt054(camt054("XX00FICT00000001", [ntry()], "XX00FICT00000009"))).code).toBe("multiple_accounts");
  });

  it("the same entry notified (camt.054) and then stated (camt.053) fingerprints the same, so the second upload is a duplicate", () => {
    const n = parseCamt054(camt054("XX00FICT00000001", [ntry({ strd: "RF18B-SG-1102" })])).lines;
    const s = parseCamt053(camt053(stmt053("XX00FICT00000001", "SGD", [ntry({ strd: "RF18B-SG-1102" }), ntry({ amt: "12.00", ind: "DBIT", ref: "FICTBK-2", e2e: ["NOTPROVIDED"] })]))).lines;
    expect(fingerprint(s[0])).toBe(fingerprint(n[0]));
    expect(fingerprint(s[1])).not.toBe(fingerprint(n[0]));
  });
});

// ---------- upload rules (pure) ----------

describe("the upload's account and fingerprint rules", () => {
  const st = (account: string, currency = "SGD") => ({ account, currency });
  it("a file naming one account is kept whole; several accounts keep the one ending in the last four characters", () => {
    expect(statementsForAccount([st("XX00FICT00004321"), st("XX00 FICT 0000 4321")], "0001")).toEqual({ ok: true, statements: [st("XX00FICT00004321"), st("XX00 FICT 0000 4321")], otherAccounts: 0 });
    expect(statementsForAccount([st("FICT-SGD-OPS-0001"), st("FICT-USD-OPS-0002", "USD"), st("FICT-SGD-OPS-0001")], "0001"))
      .toEqual({ ok: true, statements: [st("FICT-SGD-OPS-0001"), st("FICT-SGD-OPS-0001")], otherAccounts: 1 });
    expect(statementsForAccount([st("FICT-A-0002"), st("FICT-B-0003")], "0001")).toEqual({ ok: false, reason: "none", accounts: 2 });
    expect(statementsForAccount([st("FICT-A-0001"), st("FICT-B-0001")], "0001")).toEqual({ ok: false, reason: "ambiguous", accounts: 2 });
  });

  it("the end-to-end id and structured reference are row values but never part of the fingerprint", () => {
    const [l] = parseCamt053(camt053(stmt053("XX00FICT00000001", "SGD", [ntry({ strd: "RF18B-SG-1102" })]))).lines;
    const v = statementRowValues(l);
    expect(v).toMatchObject({ end_to_end_id: "B-SG-1102", remittance_ref: "RF18B-SG-1102", reference: "B-SG-1102" });
    const fp = fingerprintValues(v);
    expect(Object.keys(fp).sort()).toEqual(["amount", "bank_account", "bank_reference", "currency", "direction", "reference", "value_date"]);
    const before: BankLine = { ...l, endToEndId: undefined, remittanceRef: undefined };
    expect(fingerprint(before)).toBe(fingerprint(l)); // a line imported before these ids were read is still the same line
  });
});

// ---------- reference-first matching ----------

describe("reference-first matching on the structured ids (batch bridge)", () => {
  const net = 400816n;
  const bridgeWith = (bankLines: ReturnType<typeof engineInput>["bankLines"]) => reconcile({ ...engineInput(SG), bankLines }).bridges.find((b) => b.batchId === SG.batch.id)!;
  const line = (id: string, description: string, amountMinor: bigint, refs: { endToEndId?: string; remittanceRef?: string } = {}) =>
    ({ bankLineId: id, account: SG.account, currency: "SGD" as const, valueDate: SG.batch.day, amountMinor, description, source: "csv_import" as const, provenance: "imported", ...refs });

  it("structuredRefs splits joined ids and compares them whole", () => {
    expect(structuredRefs({ endToEndId: "E2E-1; E2E-2", remittanceRef: "RF18" })).toEqual(["E2E-1", "E2E-2", "RF18"]);
    expect(structuredRefs({})).toEqual([]);
  });

  it("a line whose end-to-end id IS the batch id is chosen over one that only mentions it in free text", () => {
    const decoy = line("A-free-text", `QUERY ABOUT ${SG.batch.id}`, 1000n);
    const e2e = line("Z-end-to-end", "FICTIONAL PAY PROVIDER SETTLEMENT", net, { endToEndId: SG.batch.id });
    // without the structured id the free-text mention is found first, and the batch cannot tie to it
    expect(bridgeWith([decoy, { ...e2e, endToEndId: undefined }])).toMatchObject({ bankLineId: "A-free-text", tied: false });
    const b = bridgeWith([decoy, e2e]);
    expect(b).toMatchObject({ bankLineId: "Z-end-to-end", tied: true, settlementVerified: false, bankLineLabel: "imported, not bank-authenticated" });
    expect(b.checks.netEqualsBankLine).toBe(true);
  });

  it("the structured remittance reference counts the same way", () => {
    expect(bridgeWith([line("A-free-text", `RE ${SG.batch.id}`, 1000n), line("Z-remittance", "SETTLEMENT", net, { remittanceRef: `RF18; ${SG.batch.id}` })]))
      .toMatchObject({ bankLineId: "Z-remittance", tied: true });
  });

  it("a reference never ties alone (the amount must agree), and an id that merely contains the batch id is not structured", () => {
    expect(bridgeWith([line("Z-end-to-end", "SETTLEMENT", net - 1n, { endToEndId: SG.batch.id })])).toMatchObject({ bankLineId: "Z-end-to-end", tied: false });
    expect(bridgeWith([line("Z-near", "SETTLEMENT", net, { endToEndId: `${SG.batch.id}X` })])).toMatchObject({ bankLineId: null, tied: false });
    // an amount alone never makes the match: the right amount with no reference is not this batch's line
    expect(bridgeWith([line("Z-amount-only", "INCOMING TRANSFER", net)])).toMatchObject({ bankLineId: null, tied: false });
  });
});

// ---------- the fictional sample files ----------

describe("sample files (samples/)", () => {
  /** The credits of the CSV sample statement: the same world the new samples describe. */
  const csvCredits = readFileSync(join(__dirname, "..", "..", "..", "samples", "kestrelbay-sample-bank-statement.csv"), "utf8").split(/\r?\n/).slice(1).filter(Boolean)
    .map((r) => r.split(";")).filter((c) => !c[4].startsWith("(") && /B-SGD-\d{8}/.test(c[3])).map((c) => [/B-SGD-\d{8}/.exec(c[3])![0], BigInt(c[4].replace(/[.,]/g, ""))]);

  it.each([
    ["kestrelbay-sample-bank-statement.camt053.xml", "camt053", parseCamt053],
    ["kestrelbay-sample-bank-notification.camt054.xml", "camt054", parseCamt054],
    ["kestrelbay-sample-bank-statement.mt940.sta", "mt940", parseMt940],
    ["kestrelbay-sample-bank-interim.mt942.sta", "mt942", parseMt942],
  ] as const)("%s is detected as %s and read with no mapping; every settlement credit carries its batch id as end-to-end id", (name, kind, parse) => {
    const bytes = sample(name);
    expect(sniffFile(bytes, name)).toMatchObject({ kind, warnings: [] });
    const r = parse(bytes);
    expect(r.statements.every((s) => s.balanced !== false)).toBe(true);
    const sg = r.lines.filter((l) => l.account === "FICT-SGD-OPS-0001" && l.direction === "credit" && l.endToEndId);
    expect(sg.length).toBeGreaterThan(0);
    for (const l of sg) expect(csvCredits).toContainEqual([l.endToEndId, l.amountMinor]);
    expect(new TextDecoder().decode(bytes)).toMatch(/FICTIONAL/);
  });

  it("the camt.053 sample covers two accounts (SGD and USD) with a reversed entry; the camt.054 and MT942 samples overlap the statements", () => {
    const s = parseCamt053(sample("kestrelbay-sample-bank-statement.camt053.xml"));
    expect(s.statements.map((x) => [x.account, x.currency, x.lines.length])).toEqual([["FICT-SGD-OPS-0001", "SGD", 11], ["FICT-USD-OPS-0002", "USD", 2]]);
    expect(s.lines.filter((l) => l.reversal).map((l) => [l.currency, l.direction])).toEqual([["USD", "debit"]]);
    expect(s.lines.filter((l) => l.direction === "credit" && l.account === "FICT-SGD-OPS-0001" && l.endToEndId).length).toBe(csvCredits.length);
    const n = parseCamt054(sample("kestrelbay-sample-bank-notification.camt054.xml")).lines.map(fingerprint);
    expect(n.length).toBe(3);
    expect(n.every((f) => s.lines.map(fingerprint).includes(f))).toBe(true);
    const final = parseMt940(sample("kestrelbay-sample-bank-statement.mt940.sta")).lines.map(fingerprint);
    const interim = parseMt942(sample("kestrelbay-sample-bank-interim.mt942.sta")).lines.map(fingerprint);
    expect(interim.length).toBe(3);
    expect(interim.every((f) => final.includes(f))).toBe(true);
  });
});
