/**
 * SWIFT MT940 customer statements and MT942 interim transaction reports → normalised bank lines. Several statements
 * per file are read in order; a SWIFT envelope ({1:...}{2:...}{4: ... -}) is tolerated.
 *  - MT940: each statement's opening balance plus its entries must equal its closing balance; a mismatch is a warning
 *    that states both figures.
 *  - MT942: an interim report carries no balances. Its currency comes from the floor limit (:34F:), and its entries
 *    must agree with its own debit and credit totals (:90D:/:90C:, number and sum); a file that disagrees is refused,
 *    because it is incomplete or changed, so nothing of it is imported.
 * ledger-grade: the :86: information to account owner is also read for its structured codes — SWIFT style
 * (/EREF/…/REMI/…/RFRF/…) and the ?20–?29 subfields (EREF+, KREF+, SVWZ+) — giving the end-to-end id and the structured
 * remittance reference (BankLine.endToEndId / remittanceRef). The reference and narrative are read exactly as before.
 * RC and RD (reversal of a credit / debit) are flagged as reversals.
 */
import { formatMinor, parseAmount } from "../decimal";
import { IngestError, smallInt, type IngestWarning } from "../errors";
import { checkFileSize, resolveLimits, type IngestLimits } from "../limits";
import { decodeText } from "../sniff";
import { currencyPrecision } from "./currency";
import { assignLineIds, expectedClosing, type BankLineDraft, type BankParseResult, type BankStatement, type StatedBalance } from "./types";

interface Field { tag: string; value: string; line: number }

/** Split the text into :tag: fields with their first line number; continuation lines join with "\n". */
function fields(text: string): Field[] {
  const out: Field[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  lines.forEach((raw, i) => {
    let line = raw
      .replace(/\{[1235]:(?:\{[^{}]*\}|[^{}])*\}/g, "") // basic, application, user and trailer blocks
      .replace(/\{4:/g, "")
      .replace(/-\}\s*$/, "");
    if (/^\s*-\s*$/.test(line)) line = "";
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) out.push({ tag: m[1], value: m[2], line: i + 1 });
    else if (line.trim() !== "" && out.length) out[out.length - 1].value += "\n" + line;
  });
  return out;
}

const BALANCE = /^([CD])(\d{6})([A-Z]{3})(\d{1,15},\d*)\s*$/;
const STATEMENT_LINE = /^(\d{6})(\d{4})?(RC|RD|C|D)([A-Z])?(\d{1,15},\d*)([NFS][A-Z0-9]{3})(.*)$/;

/** YYMMDD → YYYY-MM-DD [ASSUMPTION: YY 00–79 is 2000–2079, 80–99 is 1980–1999]. */
function yymmdd(s: string): string | undefined {
  const yy = smallInt(s.slice(0, 2));
  const y = yy < 80 ? 2000 + yy : 1900 + yy;
  return calendar(y, smallInt(s.slice(2, 4)), smallInt(s.slice(4, 6)));
}

function calendar(y: number, m: number, d: number): string | undefined {
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (m < 1 || m > 12 || d < 1 || d > days[m - 1]) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function amount(text: string, precision: number, line: number): bigint {
  const r = parseAmount(text.replace(/,$/, ""), { precision, decimalSeparator: "," });
  if (!r.ok) throw new IngestError("invalid_amount", `Line ${line}: ${r.message}`, { row: line });
  return r.value;
}

function balance(f: Field, statementCurrency?: string): StatedBalance {
  const m = BALANCE.exec(f.value.trim());
  if (!m) throw new IngestError("invalid_mt940", `Line ${f.line}: the :${f.tag}: balance "${f.value.trim()}" is not in the form C261101SGD1234,56.`, { row: f.line });
  const date = yymmdd(m[2]);
  if (!date) throw new IngestError("invalid_mt940", `Line ${f.line}: the :${f.tag}: balance has an impossible date.`, { row: f.line });
  const p = currencyPrecision(m[3]);
  if (!p.ok) throw new IngestError("unknown_currency", `Line ${f.line}: ${p.message}`, { row: f.line });
  if (statementCurrency && m[3] !== statementCurrency) throw new IngestError("invalid_mt940", `Line ${f.line}: the :${f.tag}: balance is in ${m[3]} but the statement is in ${statementCurrency}.`, { row: f.line });
  const minor = amount(m[4], p.value, f.line);
  return { date, currency: m[3], amountMinor: m[1] === "D" ? -minor : minor };
}

/** Values that mean "no end-to-end id": never kept as one. */
const NO_REFERENCE = new Set(["NONREF", "NOTPROVIDED", "NOT PROVIDED"]);
const kept = (v: string | undefined) => { const x = v?.trim().replace(/\/+$/, "").trim(); return x && !NO_REFERENCE.has(x.toUpperCase()) ? x : undefined; };

/** SWIFT-style :86: codes (as used by many European banks); only those listed split the text. */
const SWIFT_CODES = ["EREF", "KREF", "MREF", "CRED", "PREF", "IREF", "REMI", "ORDP", "BENM", "NAME", "ADDR", "BIC", "ACCW", "RTRN", "CSID", "MARF", "PURP", "RFRF", "TRCD", "CREF", "ULTB", "ULTD", "COAM", "OAMT", "CNTP", "ISDT"];
const SWIFT_CODE = new RegExp(`/(${SWIFT_CODES.join("|")})/`, "g");
/** ?20–?29 and ?60–?63 subfield keys (the German structured :86:). */
const SEPA_KEYS = /(EREF|KREF|MREF|CRED|DEBT|SVWZ|ABWA|ABWE|COAM|OAMT|IBAN|BIC)\+/g;

export interface Info86 { endToEndId?: string; remittanceRef?: string }

/**
 * The structured codes of one :86: field (continuation lines joined without a separator, as SWIFT wraps values at
 * the line length). Unknown text is ignored; free text stays in the narrative.
 */
export function readInfo86(raw: string): Info86 {
  const text = raw.split("\n").map((l) => l.trim()).join("");
  const out: Info86 = {};
  if (/^\d{3}\?\d{2}/.test(text)) {
    // ?NN subfields: the purpose subfields (?20–?29, ?60–?63) in order, then split at their keys
    const subs = [...text.matchAll(/\?(\d{2})([^?]*)/g)].filter((m) => { const n = smallInt(m[1]); return (n >= 20 && n <= 29) || (n >= 60 && n <= 63); }).map((m) => m[2]).join("");
    const keys = [...subs.matchAll(SEPA_KEYS)];
    const value = (key: string) => { const i = keys.findIndex((k) => k[1] === key); if (i < 0) return undefined; const start = keys[i].index! + keys[i][0].length; return subs.slice(start, keys[i + 1]?.index ?? subs.length); };
    const e2e = kept(value("EREF")), kref = kept(value("KREF"));
    if (e2e) out.endToEndId = e2e;
    if (kref) out.remittanceRef = kref;
    return out;
  }
  const codes = [...text.matchAll(SWIFT_CODE)];
  if (!codes.length) return out;
  const value = (code: string) => { const i = codes.findIndex((c) => c[1] === code); if (i < 0) return undefined; const start = codes[i].index! + codes[i][0].length; return text.slice(start, codes[i + 1]?.index ?? text.length); };
  const e2e = kept(value("EREF"));
  if (e2e) out.endToEndId = e2e;
  // /REMI/STRD/CUR/<ref> (or /REMI/STRD/<ref>): a structured creditor reference; /REMI/USTD//<text> is free text
  const remi = value("REMI");
  const strd = remi && /^STRD\//i.test(remi) ? kept(remi.replace(/^STRD\/(?:[A-Z]{3,4}\/)?/i, "")) : undefined;
  const ref = strd ?? kept(value("RFRF"));
  if (ref) out.remittanceRef = ref;
  return out;
}

export interface Mt940Options { limits?: Partial<IngestLimits> }

type Kind = "mt940" | "mt942";
const TOTALS = /^(\d{1,5})([A-Z]{3})(\d{1,15},\d*)\s*$/;
const FLOOR = /^([A-Z]{3})[CD]?(\d{1,15},\d*)\s*$/;

export function parseMt940(input: Uint8Array | string, opts: Mt940Options = {}): BankParseResult {
  return parseSwift(input, "mt940", opts);
}

export function parseSwift(input: Uint8Array | string, kind: Kind, opts: Mt940Options = {}): BankParseResult {
  const NAME = kind === "mt940" ? "MT940" : "MT942";
  const invalid = kind === "mt940" ? "invalid_mt940" : "invalid_mt942";
  let text: string;
  const warnings: IngestWarning[] = [];
  if (typeof input === "string") text = input;
  else {
    checkFileSize(input, resolveLimits(opts.limits));
    const d = decodeText(input);
    text = d.text;
    warnings.push(...d.warnings);
  }
  const all = fields(text);
  const firstStart = all.findIndex((f) => f.tag === "20");
  if (firstStart < 0) throw new IngestError(invalid, `No ${NAME} ${kind === "mt940" ? "statement" : "report"} found: the file has no :20: field.`);
  if (firstStart > 0) warnings.push({ code: "mt940_fields_before_statement", message: `${firstStart} field(s) before the first :20: were ignored.`, row: all[0].line });

  const groups: Field[][] = [];
  for (const f of all.slice(firstStart)) {
    if (f.tag === "20") groups.push([]);
    groups[groups.length - 1].push(f);
  }
  const maxRows = resolveLimits(opts.limits).maxDataRows;
  const statements: BankStatement[] = [];
  const drafts: BankLineDraft[] = [];
  for (const g of groups) {
    const first = g[0];
    const get = (tag: RegExp) => g.find((f) => tag.test(f.tag));
    const accountField = get(/^25P?$/);
    if (!accountField || accountField.value.trim() === "") throw new IngestError(invalid, `Line ${first.line}: the ${kind === "mt940" ? "statement" : "report"} has no :25: account.`, { row: first.line });
    const account = accountField.value.trim();
    let opening: StatedBalance | undefined, closing: StatedBalance | undefined, closingField: Field | undefined, currency: string;
    if (kind === "mt940") {
      const openingField = get(/^60[FM]$/);
      if (!openingField) throw new IngestError("invalid_mt940", `Line ${first.line}: the statement for ${account} has no :60F: opening balance.`, { row: first.line });
      opening = balance(openingField);
      currency = opening.currency;
      closingField = get(/^62[FM]$/);
      closing = closingField ? balance(closingField, currency) : undefined;
    } else {
      // MT942: the currency is stated by the floor limit indicator(s)
      const floors = g.filter((f) => f.tag === "34F");
      if (!floors.length) throw new IngestError("invalid_mt942", `Line ${first.line}: the report for ${account} has no :34F: floor limit, so its currency is unknown.`, { row: first.line });
      const ccys = floors.map((f) => { const m = FLOOR.exec(f.value.trim()); if (!m) throw new IngestError("invalid_mt942", `Line ${f.line}: the :34F: floor limit "${f.value.trim()}" is not in the form SGD0,00.`, { row: f.line }); return m[1]; });
      if (new Set(ccys).size > 1) throw new IngestError("invalid_mt942", `Line ${floors[1].line}: the report's floor limits are in different currencies (${[...new Set(ccys)].join(", ")}).`, { row: floors[1].line });
      currency = ccys[0];
    }
    const precision = currencyPrecision(currency);
    if (!precision.ok) throw new IngestError("unknown_currency", precision.message);
    const statementLines: BankLineDraft[] = [];
    g.forEach((f, i) => {
      if (f.tag !== "61") return;
      const [head, ...supplementary] = f.value.split("\n");
      const m = STATEMENT_LINE.exec(head.trim());
      if (!m) throw new IngestError(invalid, `Line ${f.line}: the :61: statement line "${head.trim()}" is not in the ${NAME} format.`, { row: f.line });
      const [, valueRaw, entryRaw, mark, , amountRaw, , rest] = m;
      const valueDate = yymmdd(valueRaw);
      if (!valueDate) throw new IngestError(invalid, `Line ${f.line}: the :61: value date ${valueRaw} is impossible.`, { row: f.line });
      let bookingDate: string | undefined;
      if (entryRaw) {
        const vy = smallInt(valueDate.slice(0, 4));
        const vm = smallInt(valueDate.slice(5, 7));
        const em = smallInt(entryRaw.slice(0, 2));
        const y = vm === 12 && em === 1 ? vy + 1 : vm === 1 && em === 12 ? vy - 1 : vy;
        bookingDate = calendar(y, em, smallInt(entryRaw.slice(2, 4)));
        if (!bookingDate) throw new IngestError(invalid, `Line ${f.line}: the :61: entry date ${entryRaw} is impossible.`, { row: f.line });
      }
      const [customerRaw, bankRaw] = rest.split("//", 2);
      const customerRef = customerRaw.trim();
      const bankReference = bankRaw?.trim() || undefined;
      const next = g[i + 1];
      const narrative = next?.tag === "86" ? next.value.split("\n").map((s) => s.trim()).filter(Boolean).join(" ") : undefined;
      const details = supplementary.map((s) => s.trim()).filter(Boolean).join(" ");
      const reference = customerRef !== "" && customerRef.toUpperCase() !== "NONREF" ? customerRef : narrative ?? details;
      const info = next?.tag === "86" ? readInfo86(next.value) : {};
      statementLines.push({
        account,
        currency,
        valueDate,
        ...(bookingDate ? { bookingDate } : {}),
        // RC (reversal of a credit) takes money out; RD (reversal of a debit) puts it back.
        direction: mark === "C" || mark === "RD" ? "credit" : "debit",
        amountMinor: amount(amountRaw, precision.value, f.line),
        reference,
        ...(narrative || details ? { narrative: [details, narrative].filter(Boolean).join(" ") } : {}),
        ...(bankReference ? { bankReference } : {}),
        ...(info.endToEndId ? { endToEndId: info.endToEndId } : {}),
        ...(info.remittanceRef ? { remittanceRef: info.remittanceRef } : {}),
        ...(mark === "RC" || mark === "RD" ? { reversal: true as const } : {}),
        sourceFormat: kind,
        sourceRow: f.line,
      });
      if (drafts.length + statementLines.length > maxRows) throw new IngestError("too_many_rows", `The file has more than ${maxRows.toLocaleString("en-US")} statement lines. Split it into smaller files.`);
    });
    let balanced: boolean | undefined;
    if (kind === "mt942") checkTotals(g, statementLines, currency, precision.value);
    else if (closing && opening) {
      const expected = expectedClosing(opening.amountMinor, statementLines);
      balanced = expected === closing.amountMinor;
      if (!balanced) {
        warnings.push({
          code: "balance_mismatch",
          message: `Statement ${first.value.trim()} for ${account}: opening ${formatMinor(opening.amountMinor, precision.value)} plus the entries gives ${formatMinor(expected, precision.value)} ${currency}, but the closing balance is ${formatMinor(closing.amountMinor, precision.value)} ${currency}.`,
          row: closingField!.line,
        });
      }
    } else if (kind === "mt940") {
      warnings.push({ code: "missing_closing_balance", message: `Statement ${first.value.trim()} for ${account} has no :62F: closing balance, so it cannot be checked.`, row: first.line });
    }
    const sequence = get(/^28C?$/)?.value.trim();
    statements.push({ sourceFormat: kind, account, currency, statementId: first.value.trim(), ...(sequence ? { sequence } : {}), ...(opening ? { opening } : {}), ...(closing ? { closing } : {}), lines: [], ...(balanced !== undefined ? { balanced } : {}) });
    drafts.push(...statementLines);
  }
  const lines = assignLineIds(drafts);
  let k = 0;
  groups.forEach((g, i) => {
    const n = g.filter((f) => f.tag === "61").length;
    statements[i].lines = lines.slice(k, k + n);
    k += n;
  });
  if (kind === "mt942") warnings.push({ code: "interim_report", message: "An MT942 interim report carries no opening or closing balance; its entries were checked against its own debit and credit totals (:90D:/:90C:)." });
  return { sourceFormat: kind, statements, lines, skipped: [], warnings };
}

/**
 * MT942: the report's own totals (:90D: debits, :90C: credits, each "number of entries, currency, sum") must agree
 * with its entries. A missing total is refused too: without it the report cannot be shown to be complete.
 */
function checkTotals(g: Field[], lines: readonly BankLineDraft[], currency: string, precision: number) {
  for (const [tag, direction, words] of [["90D", "debit", "debits"], ["90C", "credit", "credits"]] as const) {
    const f = g.find((x) => x.tag === tag);
    if (!f) throw new IngestError("invalid_mt942", `Line ${g[0].line}: the report for ${g.find((x) => /^25P?$/.test(x.tag))?.value.trim() ?? "the account"} has no :${tag}: total of ${words}, so it cannot be checked as complete.`, { row: g[0].line });
    const m = TOTALS.exec(f.value.trim());
    if (!m) throw new IngestError("invalid_mt942", `Line ${f.line}: the :${tag}: total "${f.value.trim()}" is not in the form 2SGD1250,00 (number of entries, currency, sum).`, { row: f.line });
    if (m[2] !== currency) throw new IngestError("invalid_mt942", `Line ${f.line}: the :${tag}: total is in ${m[2]} but the report is in ${currency}.`, { row: f.line });
    const mine = lines.filter((l) => l.direction === direction);
    const count = smallInt(m[1]), sum = amount(m[3], precision, f.line);
    const actual = mine.reduce((t, l) => t + l.amountMinor, 0n);
    if (count !== mine.length || sum !== actual) {
      throw new IngestError("invalid_mt942", `Line ${f.line}: the report states ${count} ${words} totalling ${formatMinor(sum, precision)} ${currency} (:${tag}:), but it holds ${mine.length} totalling ${formatMinor(actual, precision)} ${currency}. The file is incomplete or was changed; nothing was imported. Ask the bank for it again.`, { row: f.line });
    }
  }
}
