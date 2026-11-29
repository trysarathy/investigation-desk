/**
 * A tolerant reader of a SWIFT MT700 (issue of a documentary credit) text file. It reads block 4 when the file has
 * SWIFT blocks ({1:…}{2:…}{4:…-}), or the tag lines alone. It never guesses: a mandatory field that is missing or
 * malformed is an error (nothing is saved), an optional field that is missing gets the stated default with a note.
 *
 * Fields read: :20: credit number, :31C: date of issue, :31D: expiry date and place, :32B: currency and amount,
 * :39A: tolerance (+/- %), :42C: drafts at (tenor), :43P: partial shipments, :43T: transhipment, :44C: latest date of
 * shipment, :44E: port of loading, :44F: port of discharge, :45A: goods, :46A: documents required, :48: presentation
 * period, :50: applicant, :59: beneficiary, :51a: applicant bank, :52a: issuing bank, :57a: advise-through bank (the
 * block 2 receiver is the advising bank's BIC when :57a: is absent).
 */
import { parseQuantity, parseTradeAmount, TradeMoneyError, isTradeCurrency } from "./money";
import { DEFAULT_INSURANCE_COVER_PCT, DEFAULT_PRESENTATION_DAYS, type DocumentType, type LcParty, type LcTerms } from "./types";

export interface Mt700Result {
  ok: boolean;
  terms: LcTerms | null;
  parties: LcParty[];
  /** Refusals: the file cannot be used as it is (nothing is saved). */
  errors: string[];
  /** Defaults applied and fields not read, in plain English. */
  notes: string[];
  /** Every tag seen, with its raw text (for the person to compare). */
  fields: Record<string, string>;
}

export const MT700_MAX_BYTES = 64 * 1024;
const TAG = /^:(\d{2}[A-Z]?):(.*)$/;

/** The tag → text map of the message (continuation lines joined with "\n"). */
export function mt700Fields(text: string): { fields: Record<string, string>; errors: string[]; receiver: string | null } {
  const errors: string[] = [];
  let body = text.replace(/\r\n?/g, "\n");
  // an input message's block 2 names the receiver (the advising bank): I700 + 12-character LT address
  const header2 = /\{2:I700([A-Z0-9]{12})/.exec(body);
  const receiver: string | null = header2 ? header2[1].slice(0, 8) + (header2[1].slice(9, 12) === "XXX" ? "" : header2[1].slice(9, 12)) : null;
  if (/\{2:[IO](\d{3})/.test(body) && !/\{2:[IO]700/.test(body)) errors.push(`This is not an MT700 (block 2 names message type ${/\{2:[IO](\d{3})/.exec(body)![1]}).`);
  const b4 = body.indexOf("{4:");
  if (b4 >= 0) {
    const end = body.indexOf("\n-}", b4);
    if (end < 0) errors.push("Block 4 is not closed (no \"-}\" line).");
    body = body.slice(b4 + 3, end < 0 ? undefined : end);
  }
  const fields: Record<string, string> = {};
  let cur: string | null = null;
  for (const raw of body.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const m = TAG.exec(line);
    if (m) {
      cur = m[1];
      if (fields[cur] !== undefined) errors.push(`Field :${cur}: appears twice.`);
      fields[cur] = m[2];
    } else if (cur !== null && line.trim() !== "" && line.trim() !== "-}" && line.trim() !== "-") {
      fields[cur] += `\n${line}`;
    }
  }
  return { fields, errors, receiver };
}

/** SWIFT date YYMMDD → ISO (20YY; a credit is never issued before 2000). */
export function swiftDate(s: string): string | null {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const y = 2000 + Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${m[2]}-${m[3]}`;
}

const oneLine = (s: string | undefined) => (s === undefined ? null : s.split("\n").map((x) => x.trim()).filter(Boolean).join(" ") || null);

function allowed(v: string | undefined, tag: string, notes: string[], errors: string[]): boolean | null {
  if (v === undefined) { notes.push(`:${tag}: is not in the file; ${tag === "43P" ? "partial shipments" : "transhipment"} not checked.`); return null; }
  const s = v.trim().toUpperCase();
  if (/^(NOT ALLOWED|PROHIBITED|NOT PERMITTED)$/.test(s)) return false;
  if (/^(ALLOWED|PERMITTED)$/.test(s)) return true;
  if (s === "CONDITIONAL") { notes.push(`:${tag}: is CONDITIONAL; read the conditions in :47A:. Not checked.`); return null; }
  errors.push(`:${tag}: "${v.trim()}" is not ALLOWED, NOT ALLOWED or CONDITIONAL.`);
  return null;
}

/** Which document type a line of :46A: asks for (null: a document Clearline does not read). */
export function documentTypeOf(line: string): DocumentType | null {
  const s = line.toUpperCase();
  if (/\bBILLS? OF EXCHANGE\b|\bDRAFTS?\b/.test(s) && !/LADING/.test(s)) return "bill_of_exchange";
  if (/INSURANCE (CERTIFICATE|POLICY)|\bINSURANCE\b/.test(s)) return "insurance_certificate";
  if (/BILLS? OF LADING|\bB\/L\b|OCEAN BILL|\bEBL\b|ELECTRONIC BILL/.test(s)) return "bill_of_lading";
  if (/PACKING LIST/.test(s)) return "packing_list";
  if (/CERTIFICATE OF ORIGIN/.test(s)) return "certificate_of_origin";
  if (/INSPECTION CERTIFICATE|CERTIFICATE OF INSPECTION/.test(s)) return "inspection_certificate";
  if (/COMMERCIAL INVOICE|SIGNED INVOICE|\bINVOICES?\b/.test(s)) return "commercial_invoice";
  return null;
}

/** :46A: split into its items ("+…" or "1)…" / "1. …" items; else one item per line). */
export function documentsRequired(text: string): { type: DocumentType | null; text: string }[] {
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const items: string[] = [];
  const starts = (l: string) => /^(\+|\d{1,2}[).]\s*)/.test(l);
  const anyMarked = lines.some(starts);
  for (const l of lines) {
    if (!anyMarked || starts(l) || items.length === 0) items.push(l.replace(/^(\+|\d{1,2}[).])\s*/, ""));
    else items[items.length - 1] += ` ${l}`;
  }
  return items.filter(Boolean).map((t) => ({ type: documentTypeOf(t), text: t }));
}

/** Name and address of a party field (:50:, :59:, :52D: …); a leading "/account" line is skipped. */
function partyOf(v: string): { name: string; address: string | null } {
  const lines = v.split("\n").map((x) => x.trim()).filter(Boolean);
  if (lines[0]?.startsWith("/")) lines.shift();
  return { name: lines[0] ?? "", address: lines.slice(1).join(", ") || null };
}
/** A bank field :xxA: (BIC) or :xxD: (name and address). */
function bankOf(fields: Record<string, string>, tag: string): { name: string; address: string | null; identifier: string | null } | null {
  const a = fields[`${tag}A`], d = fields[`${tag}D`];
  if (d !== undefined) { const p = partyOf(d); return { ...p, identifier: a ? a.trim() : null }; }
  if (a !== undefined) {
    const lines = a.split("\n").map((x) => x.trim()).filter((x) => x && !x.startsWith("/"));
    return lines[0] ? { name: lines[0], address: null, identifier: lines[0] } : null;
  }
  return null;
}
const COUNTRY_WORDS: Record<string, string> = { AUSTRALIA: "AU", SINGAPORE: "SG", MALAYSIA: "MY", "UNITED STATES": "US", "HONG KONG": "HK", CHINA: "CN", JAPAN: "JP", "NEW ZEALAND": "NZ", "UNITED KINGDOM": "GB" };
function countryIn(address: string | null): string | null {
  if (!address) return null;
  const s = address.toUpperCase();
  for (const [w, c] of Object.entries(COUNTRY_WORDS)) if (s.includes(w)) return c;
  return null;
}

export function parseMt700(input: string | Uint8Array): Mt700Result {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const fail = (msg: string): Mt700Result => ({ ok: false, terms: null, parties: [], errors: [msg], notes: [], fields: {} });
  if (bytes.byteLength === 0) return fail("The file is empty.");
  if (bytes.byteLength > MT700_MAX_BYTES) return fail(`The file is larger than ${MT700_MAX_BYTES / 1024} KB; an MT700 is much smaller.`);
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return fail("The file is not text (UTF-8 or ASCII)."); }
  if (/[\u0000-\u0008\u000e-\u001f]/.test(text)) return fail("The file holds control characters; it is not an MT700 text file.");

  const { fields, errors, receiver } = mt700Fields(text);
  const notes: string[] = [];
  if (Object.keys(fields).length === 0) return { ok: false, terms: null, parties: [], errors: ["No SWIFT fields (lines like \":20:…\") were found.", ...errors], notes, fields };
  const need = (tag: string, what: string) => { if (fields[tag] === undefined || !fields[tag].trim()) { errors.push(`:${tag}: (${what}) is missing.`); return null; } return fields[tag].trim(); };

  const lcNumber = need("20", "documentary credit number");
  const issueDate = fields["31C"] !== undefined ? swiftDate(fields["31C"]) : null;
  if (fields["31C"] !== undefined && !issueDate) errors.push(`:31C: "${fields["31C"].trim()}" is not a date (YYMMDD).`);

  let currency = "", amountMinor: bigint | null = null;
  const f32 = need("32B", "currency and amount");
  if (f32 !== null) {
    const m = /^([A-Z]{3})([0-9,]+)$/.exec(f32.replace(/\s+/g, ""));
    if (!m) errors.push(`:32B: "${f32}" is not a currency code followed by an amount (e.g. USD100000,00).`);
    else if (!isTradeCurrency(m[1])) errors.push(`:32B: currency ${m[1]} is not supported.`);
    else {
      currency = m[1];
      try { amountMinor = parseTradeAmount(m[2], currency, { swift: true }); } catch (e) { errors.push(`:32B: ${(e as TradeMoneyError).message}`); }
      if (amountMinor !== null && amountMinor <= 0n) { errors.push(":32B: the amount must be more than zero."); amountMinor = null; }
    }
  }

  let plus = 0, minus = 0;
  if (fields["39A"] !== undefined) {
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(fields["39A"].trim());
    if (!m) errors.push(`:39A: "${fields["39A"].trim()}" is not a tolerance like 05/05.`);
    else { plus = Number(m[1]); minus = Number(m[2]); }
  } else notes.push(":39A: is not in the file: no amount tolerance (0/0).");
  if (fields["39B"] !== undefined) notes.push(`:39B: "${oneLine(fields["39B"])}" is shown but not checked.`);

  let expiryDate = "", expiryPlace: string | null = null;
  const f31 = need("31D", "date and place of expiry");
  if (f31 !== null) {
    const m = /^(\d{6})\s*([\s\S]*)$/.exec(f31);
    const d = m ? swiftDate(m[1]) : null;
    if (!d) errors.push(`:31D: "${oneLine(f31)}" does not start with a date (YYMMDD).`);
    else { expiryDate = d; expiryPlace = oneLine(m![2]); }
  }

  let latestShipmentDate: string | null = null;
  if (fields["44C"] !== undefined) {
    latestShipmentDate = swiftDate(fields["44C"]);
    if (!latestShipmentDate) errors.push(`:44C: "${fields["44C"].trim()}" is not a date (YYMMDD).`);
  } else notes.push(fields["44D"] !== undefined ? ":44C: is not in the file (a shipment period :44D: is shown but not checked)." : ":44C: is not in the file: the latest shipment date is not checked.");

  let presentationPeriodDays = DEFAULT_PRESENTATION_DAYS;
  if (fields["48"] !== undefined) {
    const m = /^(\d{1,3})\b/.exec(fields["48"].trim());
    if (!m) errors.push(`:48: "${oneLine(fields["48"])}" does not start with a number of days.`);
    else presentationPeriodDays = Number(m[1]);
  } else notes.push(`:48: is not in the file: documents are due within ${DEFAULT_PRESENTATION_DAYS} calendar days after shipment and before expiry (UCP 600 article 14(c)).`);

  const goods = fields["45A"] !== undefined ? fields["45A"].split("\n").map((x) => x.trim().replace(/^\+\s*/, "")).filter(Boolean).join(" ") : null;
  if (goods === null) notes.push(":45A: is not in the file: goods descriptions are not compared with the credit.");
  let quantity: string | null = null, quantityUnit: string | null = null;
  if (goods) {
    const q = /\b(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(KGS?|KILOGRAMS?|MT|METRIC TONS?|TONNES?|LBS?|UNITS?|PCS|PIECES|BALES|CARTONS)\b/i.exec(goods);
    if (q && parseQuantity(q[1]) !== null) { quantity = q[1].replace(/,/g, ""); quantityUnit = normaliseUnit(q[2]); }
  }
  const required = fields["46A"] !== undefined ? documentsRequired(fields["46A"]) : [];
  if (fields["46A"] === undefined) notes.push(":46A: is not in the file: no list of required documents to check against.");
  for (const r of required) if (r.type === null) notes.push(`Required document not read by Clearline: "${r.text.slice(0, 80)}" (check it by hand).`);
  let cover = DEFAULT_INSURANCE_COVER_PCT;
  const ins = required.find((r) => r.type === "insurance_certificate");
  const pct = ins ? /(\d{2,3})\s*(?:PCT|PERCENT|%)/i.exec(ins.text) : null;
  if (pct) cover = Number(pct[1]);
  else if (ins) notes.push(`The insurance requirement states no cover percentage: ${DEFAULT_INSURANCE_COVER_PCT}% of the invoice value is used (UCP 600 article 28(f)(ii)).`);

  const tenor = oneLine(fields["42C"]);
  const partial = allowed(fields["43P"], "43P", notes, errors);
  const tranship = allowed(fields["43T"], "43T", notes, errors);
  const portOfLoading = oneLine(fields["44E"]), portOfDischarge = oneLine(fields["44F"]);
  if (!portOfLoading) notes.push(":44E: is not in the file: the port of loading is not checked.");
  if (!portOfDischarge) notes.push(":44F: is not in the file: the port of discharge is not checked.");

  const parties: LcParty[] = [];
  const f50 = need("50", "applicant"), f59 = need("59", "beneficiary");
  if (f50) { const p = partyOf(f50); parties.push({ role: "importer", name: p.name, address: p.address, country: countryIn(p.address), identifier: null }); }
  if (f59) { const p = partyOf(f59); parties.push({ role: "exporter", name: p.name, address: p.address, country: countryIn(p.address), identifier: null }); }
  const issuing = bankOf(fields, "52"), applicantBank = bankOf(fields, "51"), advising = bankOf(fields, "57");
  if (issuing) parties.push({ role: "issuing_bank", ...issuing, country: countryIn(issuing.address) });
  else if (applicantBank) { parties.push({ role: "issuing_bank", ...applicantBank, country: countryIn(applicantBank.address) }); notes.push(":52a: is not in the file: the applicant bank (:51a:) is shown as the issuing bank."); }
  if (advising) parties.push({ role: "advising_bank", ...advising, country: countryIn(advising.address) });
  else if (receiver) parties.push({ role: "advising_bank", name: receiver, address: null, country: null, identifier: receiver });
  for (const tag of ["40A", "40E", "41A", "41D", "42A", "42D", "47A", "49", "71D", "78"]) if (fields[tag] !== undefined && !["40A", "40E"].includes(tag)) notes.push(`:${tag}: is shown but not checked by Clearline.`);

  if (errors.length || amountMinor === null || !lcNumber || !expiryDate) return { ok: false, terms: null, parties, errors, notes, fields };
  return {
    ok: true, parties, errors: [], notes, fields,
    terms: {
      lcNumber, issueDate, currency, amountMinor: amountMinor.toString(), tolerancePlusPct: plus, toleranceMinusPct: minus, expiryDate, expiryPlace,
      latestShipmentDate, presentationPeriodDays, portOfLoading, portOfDischarge, goodsDescription: goods, quantity, quantityUnit,
      requiredDocuments: required, partialShipmentsAllowed: partial, transhipmentAllowed: tranship, insuranceCoverPct: cover, tenor,
    },
  };
}

export function normaliseUnit(u: string | null | undefined): string | null {
  if (!u) return null;
  const s = u.trim().toUpperCase();
  if (/^(KGS?|KILOGRAMS?|KILOS?)$/.test(s)) return "KG";
  if (/^(MT|METRIC TONS?|TONNES?)$/.test(s)) return "MT";
  if (/^(LBS?|POUNDS?)$/.test(s)) return "LB";
  if (/^(PCS|PIECES?|UNITS?)$/.test(s)) return "PCS";
  return s;
}
