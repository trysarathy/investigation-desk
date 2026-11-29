/**
 * The documentary cross-check (pure; no database, no clock). Every presented document is compared with the credit's
 * terms and with the other documents. Each result is a POSSIBLE discrepancy, with the exact fields side by side, for
 * a human document examiner: Clearline never declares a presentation compliant (an empty list means only that these
 * checks found nothing) and never triggers a payment.
 *
 * Defaults when the credit says nothing else: documents within 21 calendar days after the shipment date and not after
 * expiry (UCP 600 article 14(c)); insurance at least 110% of the invoice (CIF/CIP) value, in the credit's currency
 * (article 28(f)); the invoice quantity within 5% of a quantity the credit states (article 30(b), not for counted units).
 */
import { normaliseUnit } from "./mt700";
import { displayTradeAmount, parseQuantity, parseTradeAmount, percentOfCeil, toleranceWindow } from "./money";
import { DOCUMENT_LABELS, type DocFields, type DocumentType, type Finding, type FindingSide, type LcTerms, type PresentedDocument, type Severity } from "./types";

export const CROSS_CHECK_VERSION = "trade-cross-check-v1";
export const DEFAULT_QUANTITY_TOLERANCE_PCT = 5;

export interface CrossCheckInput {
  terms: LcTerms;
  /** The latest version of each presented document. */
  documents: PresentedDocument[];
  /** The date the documents were presented (yyyy-mm-dd); null = not stated (presentation-period checks are skipped). */
  presentationDate: string | null;
  /** Names of the parties of the credit (from :50:/:59: or entered). */
  applicant?: string | null;
  beneficiary?: string | null;
}

const lc = (field: string, label: string, value: string | null | undefined): FindingSide => ({ source: "lc", field, label, value: value ?? null });
const doc = (type: DocumentType, field: string, label: string, value: string | null | undefined): FindingSide => ({ source: type, field, label, value: value ?? null });
const v = (f: DocFields, k: string): string | null => { const x = f[k]; return typeof x === "string" && x.trim() ? x.trim() : null; };

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Upper-case words, punctuation dropped, common legal-form spellings unified ("PTY. LTD." = "PTY LTD"). */
export function normaliseName(s: string | null): string {
  return (s ?? "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9 ]+/g, " ").replace(/\bLIMITED\b/g, "LTD").replace(/\bPROPRIETARY\b/g, "PTY")
    .replace(/\bPRIVATE\b/g, "PTE").replace(/\s+/g, " ").trim();
}
/** A port name for comparison: upper case, words only, a trailing country or "PORT"/"ANY PORT" kept as written. */
export function normalisePort(s: string | null): string {
  return (s ?? "").toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\b(PORT OF|SEAPORT|SEA PORT)\b/g, " ").replace(/\s+/g, " ").trim();
}
const STOP = new Set(["THE", "AND", "OF", "FOR", "WITH", "AS", "PER", "IN", "TO", "ON", "AT", "BY", "FROM", "ORDER", "NO", "NUMBER", "ABOUT", "TOTAL", "NET", "GROSS",
  "KG", "KGS", "MT", "LB", "LBS", "PCS", "TERMS", "CIF", "CFR", "FOB", "CIP", "INCOTERMS", "DETAILS", "PROFORMA", "INVOICE", "CONTRACT", "DATED"]);
export function goodsWords(s: string | null): Set<string> {
  return new Set((s ?? "").toUpperCase().replace(/[^A-Z ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** The credit's "INVOICE"-like amounts (invoice, draft) and their window. */
function amountOf(f: DocFields, key: string, currency: string): bigint | null {
  const s = v(f, key);
  if (!s) return null;
  try { return parseTradeAmount(s, currency); } catch { return null; }
}

export function crossCheck(input: CrossCheckInput): Finding[] {
  const t = input.terms;
  const out: Finding[] = [];
  const add = (code: string, severity: Severity, message: string, a: FindingSide, b: FindingSide) => out.push({ code, severity, message, a, b });
  const byType = new Map<DocumentType, PresentedDocument>();
  for (const d of input.documents) if (d.type !== "letter_of_credit") byType.set(d.type, d);
  const get = (type: DocumentType) => byType.get(type)?.fields;
  const lcAmount = BigInt(t.amountMinor);
  const win = toleranceWindow(lcAmount, t.tolerancePlusPct, t.toleranceMinusPct);
  const money = (m: bigint | null, c = t.currency) => (m === null ? null : displayTradeAmount(m, c));

  // 1. required documents presented
  const wanted = new Set(t.requiredDocuments.map((r) => r.type).filter((x): x is DocumentType => x !== null));
  if (t.tenor) wanted.add("bill_of_exchange");
  for (const type of wanted) {
    if (!byType.has(type)) add("DOCUMENT_MISSING", "high", `The credit asks for a ${DOCUMENT_LABELS[type].toLowerCase()}, and none has been uploaded.`,
      lc("requiredDocuments", "Documents required (:46A:)", t.requiredDocuments.find((r) => r.type === type)?.text ?? (type === "bill_of_exchange" ? `Drafts at ${t.tenor}` : DOCUMENT_LABELS[type])),
      doc(type, "document", DOCUMENT_LABELS[type], null));
  }

  // 2. invoice: currency, amount within tolerance, quantity, goods, parties, credit number
  const inv = get("commercial_invoice");
  let invoiceAmount: bigint | null = null;
  if (inv) {
    const cur = v(inv, "currency")?.toUpperCase() ?? null;
    if (cur && cur !== t.currency) add("INVOICE_CURRENCY_MISMATCH", "high", `The invoice is in ${cur}; the credit is in ${t.currency}.`, lc("currency", "Credit currency (:32B:)", t.currency), doc("commercial_invoice", "currency", "Invoice currency", cur));
    else {
      invoiceAmount = amountOf(inv, "amount", t.currency);
      if (invoiceAmount === null) add("INVOICE_AMOUNT_UNREADABLE", "medium", "The invoice amount could not be read as an exact amount in the credit's currency.", lc("amount", "Credit amount (:32B:)", money(lcAmount)), doc("commercial_invoice", "amount", "Invoice amount", v(inv, "amount")));
      else if (invoiceAmount > win.max) {
        add("INVOICE_OVER_TOLERANCE", "high", `The invoice amount is more than the credit allows: ${money(lcAmount)} plus ${t.tolerancePlusPct}% is at most ${money(win.max)}.`,
          lc("amount", `Credit amount (:32B:) +${t.tolerancePlusPct}% (:39A:)`, `${money(lcAmount)} (at most ${money(win.max)})`), doc("commercial_invoice", "amount", "Invoice amount", money(invoiceAmount)));
      } else if (invoiceAmount < win.min && t.partialShipmentsAllowed === false) {
        add("INVOICE_UNDER_TOLERANCE", "medium", `The invoice amount is less than the credit's amount minus ${t.toleranceMinusPct}% (${money(win.min)}), and partial shipments are not allowed.`,
          lc("amount", `Credit amount (:32B:) -${t.toleranceMinusPct}% (:39A:)`, `${money(lcAmount)} (at least ${money(win.min)})`), doc("commercial_invoice", "amount", "Invoice amount", money(invoiceAmount)));
      }
    }
    if (input.beneficiary && v(inv, "seller") && normaliseName(v(inv, "seller")) !== normaliseName(input.beneficiary)) {
      add("INVOICE_SELLER_NOT_BENEFICIARY", "high", "The invoice is not issued by the beneficiary named in the credit (UCP 600 article 18(a)(i)).", lc("beneficiary", "Beneficiary (:59:)", input.beneficiary), doc("commercial_invoice", "seller", "Invoice seller", v(inv, "seller")));
    }
    if (input.applicant && v(inv, "buyer") && normaliseName(v(inv, "buyer")) !== normaliseName(input.applicant)) {
      add("INVOICE_BUYER_NOT_APPLICANT", "high", "The invoice is not made out in the name of the applicant (UCP 600 article 18(a)(ii)).", lc("applicant", "Applicant (:50:)", input.applicant), doc("commercial_invoice", "buyer", "Invoice buyer", v(inv, "buyer")));
    }
    if (t.lcNumber && v(inv, "lcNumber") && v(inv, "lcNumber")!.replace(/\s+/g, "").toUpperCase() !== t.lcNumber.replace(/\s+/g, "").toUpperCase()) {
      add("INVOICE_CREDIT_NUMBER_MISMATCH", "low", "The credit number quoted on the invoice is not the credit's number.", lc("lcNumber", "Credit number (:20:)", t.lcNumber), doc("commercial_invoice", "lcNumber", "Credit number on the invoice", v(inv, "lcNumber")));
    }
    // the invoice's goods description must correspond with the credit's
    if (t.goodsDescription && v(inv, "goodsDescription")) {
      const want = goodsWords(t.goodsDescription), have = goodsWords(v(inv, "goodsDescription"));
      const missing = [...want].filter((w) => !have.has(w));
      if (missing.length) add("INVOICE_GOODS_MISMATCH", "high", `The invoice's goods description does not correspond with the credit's (missing: ${missing.join(", ")}).`, lc("goodsDescription", "Goods (:45A:)", t.goodsDescription), doc("commercial_invoice", "goodsDescription", "Invoice goods", v(inv, "goodsDescription")));
    }
    // quantity against the credit (5% either way unless counted in units)
    const q = parseQuantity(v(inv, "quantity") ?? ""), lq = parseQuantity(t.quantity ?? "");
    const iu = normaliseUnit(v(inv, "quantityUnit")), lu = normaliseUnit(t.quantityUnit);
    if (q !== null && lq !== null && (!iu || !lu || iu === lu)) {
      const counted = lu === "PCS";
      const qw = counted ? { min: lq, max: lq } : toleranceWindow(lq, DEFAULT_QUANTITY_TOLERANCE_PCT, DEFAULT_QUANTITY_TOLERANCE_PCT);
      if (q < qw.min || q > qw.max) add("INVOICE_QUANTITY_MISMATCH", "medium", counted ? "The invoice quantity is not the quantity the credit states." : `The invoice quantity is more than ${DEFAULT_QUANTITY_TOLERANCE_PCT}% away from the quantity the credit states (UCP 600 article 30(b)).`,
        lc("quantity", "Quantity in the goods (:45A:)", `${t.quantity} ${t.quantityUnit ?? ""}`.trim()), doc("commercial_invoice", "quantity", "Invoice quantity", `${v(inv, "quantity")} ${v(inv, "quantityUnit") ?? ""}`.trim()));
    }
  }

  // 3. quantities and goods consistent across documents (each compared with the invoice, or the B/L without one)
  const anchorType: DocumentType | null = inv ? "commercial_invoice" : byType.has("bill_of_lading") ? "bill_of_lading" : null;
  if (anchorType) {
    const anchor = get(anchorType)!;
    const aq = parseQuantity(v(anchor, "quantity") ?? ""), au = normaliseUnit(v(anchor, "quantityUnit"));
    for (const type of ["bill_of_lading", "packing_list", "certificate_of_origin", "inspection_certificate"] as const) {
      if (type === anchorType) continue;
      const f = get(type);
      if (!f) continue;
      const q = parseQuantity(v(f, "quantity") ?? ""), u = normaliseUnit(v(f, "quantityUnit"));
      if (aq !== null && q !== null && (!au || !u || au === u) && q !== aq) {
        add("QUANTITY_MISMATCH", "medium", `The quantity on the ${DOCUMENT_LABELS[type].toLowerCase()} is not the quantity on the ${DOCUMENT_LABELS[anchorType].toLowerCase()}.`,
          doc(anchorType, "quantity", `${DOCUMENT_LABELS[anchorType]} quantity`, `${v(anchor, "quantity")} ${v(anchor, "quantityUnit") ?? ""}`.trim()), doc(type, "quantity", `${DOCUMENT_LABELS[type]} quantity`, `${v(f, "quantity")} ${v(f, "quantityUnit") ?? ""}`.trim()));
      } else if (aq !== null && q !== null && au && u && au !== u) {
        add("QUANTITY_UNIT_MISMATCH", "low", `The ${DOCUMENT_LABELS[type].toLowerCase()} states the quantity in another unit; compare it by hand.`,
          doc(anchorType, "quantityUnit", `${DOCUMENT_LABELS[anchorType]} unit`, au), doc(type, "quantityUnit", `${DOCUMENT_LABELS[type]} unit`, u));
      }
      // other documents may describe the goods in general terms, but not in terms that conflict with the credit
      const ref = t.goodsDescription ?? v(anchor, "goodsDescription");
      const desc = v(f, "goodsDescription");
      if (ref && desc) {
        const want = goodsWords(ref), have = goodsWords(desc);
        if (have.size && ![...have].some((w) => want.has(w))) add("GOODS_DESCRIPTION_CONFLICT", "medium", `The goods on the ${DOCUMENT_LABELS[type].toLowerCase()} share no word with the credit's description (UCP 600 article 14(e)).`,
          t.goodsDescription ? lc("goodsDescription", "Goods (:45A:)", ref) : doc(anchorType, "goodsDescription", `${DOCUMENT_LABELS[anchorType]} goods`, ref), doc(type, "goodsDescription", `${DOCUMENT_LABELS[type]} goods`, desc));
      }
    }
  }

  // 4. transport: shipment date, presentation period, expiry, ports, transhipment
  const bl = get("bill_of_lading");
  const shipped = bl ? v(bl, "onBoardDate") : null;
  if (bl) {
    if (!isDate(shipped)) add("BL_NO_ON_BOARD_DATE", "high", "The bill of lading shows no shipped-on-board date that can be read, so the shipment date cannot be checked.", lc("latestShipmentDate", "Latest shipment (:44C:)", t.latestShipmentDate), doc("bill_of_lading", "onBoardDate", "Shipped on board", shipped));
    else if (t.latestShipmentDate && shipped > t.latestShipmentDate) {
      add("LATE_SHIPMENT", "high", `The goods were shipped on board on ${shipped}, after the latest shipment date ${t.latestShipmentDate}.`, lc("latestShipmentDate", "Latest shipment (:44C:)", t.latestShipmentDate), doc("bill_of_lading", "onBoardDate", "Shipped on board", shipped));
    }
    for (const [key, term, label, tag] of [["portOfLoading", t.portOfLoading, "Port of loading", "44E"], ["portOfDischarge", t.portOfDischarge, "Port of discharge", "44F"]] as const) {
      const got = v(bl, key);
      if (term && got && normalisePort(got) !== normalisePort(term) && !/\bANY\b/.test(normalisePort(term))) {
        add(key === "portOfLoading" ? "PORT_OF_LOADING_MISMATCH" : "PORT_OF_DISCHARGE_MISMATCH", "high", `The bill of lading's ${label.toLowerCase()} is ${got}; the credit says ${term}.`, lc(key, `${label} (:${tag}:)`, term), doc("bill_of_lading", key, label, got));
      }
    }
    const via = v(bl, "portOfTranshipment");
    if (via && t.transhipmentAllowed === false) add("TRANSHIPMENT_NOT_ALLOWED", "medium", `The bill of lading shows transhipment at ${via}; the credit does not allow transhipment (check UCP 600 article 20(c) for containers).`, lc("transhipmentAllowed", "Transhipment (:43T:)", "NOT ALLOWED"), doc("bill_of_lading", "portOfTranshipment", "Port of transhipment", via));
  }
  const p = input.presentationDate;
  if (isDate(p)) {
    if (isDate(shipped)) {
      const due = addDays(shipped, t.presentationPeriodDays);
      if (p > due) add("LATE_PRESENTATION", "high", `The documents were presented on ${p}, more than ${t.presentationPeriodDays} calendar days after shipment (due by ${due}).`,
        lc("presentationPeriodDays", t.presentationPeriodDays === 21 ? "Presentation period (21 days by default)" : "Presentation period (:48:)", `${t.presentationPeriodDays} days after ${shipped}: by ${due}`), { source: "lc", field: "presentationDate", label: "Presented on", value: p });
    }
    if (p > t.expiryDate) add("PRESENTED_AFTER_EXPIRY", "high", `The documents were presented on ${p}, after the credit expired on ${t.expiryDate}.`, lc("expiryDate", "Expiry (:31D:)", `${t.expiryDate}${t.expiryPlace ? ` ${t.expiryPlace}` : ""}`), { source: "lc", field: "presentationDate", label: "Presented on", value: p });
  }

  // 5. insurance: in the credit's currency, at least the cover %, dated no later than shipment
  const ins = get("insurance_certificate");
  if (ins) {
    const cur = v(ins, "currency")?.toUpperCase() ?? null;
    if (cur && cur !== t.currency) add("INSURANCE_CURRENCY_MISMATCH", "high", `The insurance is in ${cur}; it must be in the credit's currency (${t.currency}) (UCP 600 article 28(f)(i)).`, lc("currency", "Credit currency (:32B:)", t.currency), doc("insurance_certificate", "currency", "Insurance currency", cur));
    else {
      const insured = amountOf(ins, "insuredAmount", t.currency);
      const basis = invoiceAmount ?? lcAmount;
      const need = percentOfCeil(basis, t.insuranceCoverPct);
      if (insured === null) add("INSURANCE_AMOUNT_UNREADABLE", "medium", "The insured amount could not be read as an exact amount in the credit's currency.", lc("insuranceCoverPct", "Insurance cover", `${t.insuranceCoverPct}%`), doc("insurance_certificate", "insuredAmount", "Insured amount", v(ins, "insuredAmount")));
      else if (insured < need) add("INSURANCE_UNDER_COVER", "high", `The insurance covers ${money(insured)}, less than ${t.insuranceCoverPct}% of the ${invoiceAmount !== null ? "invoice" : "credit"} value (${money(need)}).`,
        invoiceAmount !== null ? doc("commercial_invoice", "amount", `${t.insuranceCoverPct}% of the invoice amount`, `${money(need)} (${t.insuranceCoverPct}% of ${money(invoiceAmount)})`) : lc("amount", `${t.insuranceCoverPct}% of the credit amount`, `${money(need)} (${t.insuranceCoverPct}% of ${money(lcAmount)})`),
        doc("insurance_certificate", "insuredAmount", "Insured amount", money(insured)));
    }
    const issued = v(ins, "issueDate");
    if (isDate(issued) && isDate(shipped) && issued > shipped) add("INSURANCE_AFTER_SHIPMENT", "high", `The insurance is dated ${issued}, after the shipment date ${shipped} (UCP 600 article 28(e)).`, doc("bill_of_lading", "onBoardDate", "Shipped on board", shipped), doc("insurance_certificate", "issueDate", "Insurance date", issued));
  }

  // 6. the draft: currency, amount = invoice, drawer = beneficiary, tenor
  const boe = get("bill_of_exchange");
  if (boe) {
    const cur = v(boe, "currency")?.toUpperCase() ?? null;
    if (cur && cur !== t.currency) add("DRAFT_CURRENCY_MISMATCH", "high", `The draft is in ${cur}; the credit is in ${t.currency}.`, lc("currency", "Credit currency (:32B:)", t.currency), doc("bill_of_exchange", "currency", "Draft currency", cur));
    else {
      const amt = amountOf(boe, "amount", t.currency);
      if (amt !== null && invoiceAmount !== null && amt !== invoiceAmount) add("DRAFT_AMOUNT_MISMATCH", "high", "The draft amount is not the invoice amount.", doc("commercial_invoice", "amount", "Invoice amount", money(invoiceAmount)), doc("bill_of_exchange", "amount", "Draft amount", money(amt)));
      else if (amt !== null && invoiceAmount === null && amt > win.max) add("DRAFT_OVER_TOLERANCE", "high", `The draft is for more than the credit allows (at most ${money(win.max)}).`, lc("amount", "Credit amount (:32B:/:39A:)", money(win.max)), doc("bill_of_exchange", "amount", "Draft amount", money(amt)));
    }
    if (input.beneficiary && v(boe, "drawer") && normaliseName(v(boe, "drawer")) !== normaliseName(input.beneficiary)) add("DRAFT_DRAWER_NOT_BENEFICIARY", "medium", "The draft is not drawn by the beneficiary.", lc("beneficiary", "Beneficiary (:59:)", input.beneficiary), doc("bill_of_exchange", "drawer", "Drawer", v(boe, "drawer")));
    const tenor = v(boe, "tenor");
    if (t.tenor && tenor && normaliseName(tenor) !== normaliseName(t.tenor)) add("DRAFT_TENOR_MISMATCH", "medium", `The draft's tenor is "${tenor}"; the credit says drafts at "${t.tenor}".`, lc("tenor", "Drafts at (:42C:)", t.tenor), doc("bill_of_exchange", "tenor", "Draft tenor", tenor));
  }

  // 7. other names consistent: the certificate of origin's exporter is the beneficiary
  const coo = get("certificate_of_origin");
  if (coo && input.beneficiary && v(coo, "exporter") && normaliseName(v(coo, "exporter")) !== normaliseName(input.beneficiary)) {
    add("ORIGIN_EXPORTER_MISMATCH", "low", "The exporter on the certificate of origin is not the beneficiary; check whether the credit allows a third party.", lc("beneficiary", "Beneficiary (:59:)", input.beneficiary), doc("certificate_of_origin", "exporter", "Exporter", v(coo, "exporter")));
  }
  return out;
}
