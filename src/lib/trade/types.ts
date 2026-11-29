/**
 * Documentary trade finance: the shapes shared by the MT700 parser, the cross-check engine, the server and the
 * screens. Clearline never declares a presentation compliant and never triggers a payment: every finding is a
 * POSSIBLE discrepancy for a human document examiner to accept or reject.
 */

export const PARTY_ROLES = ["importer", "exporter", "issuing_bank", "advising_bank", "negotiating_bank", "carrier", "insurer", "chamber_of_commerce"] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];
export const PARTY_ROLE_LABELS: Record<PartyRole, string> = {
  importer: "Importer (applicant)", exporter: "Exporter (beneficiary)", issuing_bank: "Issuing bank", advising_bank: "Advising bank",
  negotiating_bank: "Negotiating bank", carrier: "Carrier", insurer: "Insurer", chamber_of_commerce: "Chamber of commerce",
};

export const DOCUMENT_TYPES = ["letter_of_credit", "commercial_invoice", "bill_of_lading", "packing_list", "certificate_of_origin", "insurance_certificate", "inspection_certificate", "bill_of_exchange"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  letter_of_credit: "Letter of credit (MT700)", commercial_invoice: "Commercial invoice", bill_of_lading: "Bill of lading", packing_list: "Packing list",
  certificate_of_origin: "Certificate of origin", insurance_certificate: "Insurance certificate", inspection_certificate: "Inspection certificate",
  bill_of_exchange: "Bill of exchange (draft)",
};
/** The documents of a presentation (the letter of credit itself is the reference, not presented). */
export const PRESENTED_TYPES = DOCUMENT_TYPES.filter((d) => d !== "letter_of_credit");

export interface LcParty { role: PartyRole; name: string; address?: string | null; country?: string | null; identifier?: string | null }

/** The terms of the documentary credit (entered by a person or read from an MT700). Dates are ISO yyyy-mm-dd. */
export interface LcTerms {
  lcNumber: string | null;
  issueDate: string | null;
  currency: string;
  /** Exact minor units, as a decimal-free integer string (JSON-safe). */
  amountMinor: string;
  tolerancePlusPct: number;
  toleranceMinusPct: number;
  expiryDate: string;
  expiryPlace: string | null;
  latestShipmentDate: string | null;
  /** Calendar days after shipment; 21 when the credit says nothing else (UCP 600 article 14(c)). */
  presentationPeriodDays: number;
  portOfLoading: string | null;
  portOfDischarge: string | null;
  goodsDescription: string | null;
  /** The quantity stated in the goods description, when there is one ("8000" + "KG"). */
  quantity: string | null;
  quantityUnit: string | null;
  requiredDocuments: { type: DocumentType | null; text: string }[];
  partialShipmentsAllowed: boolean | null;
  transhipmentAllowed: boolean | null;
  /** Minimum insurance cover as % of the invoice (CIF/CIP) value; 110 by default (UCP 600 article 28(f)(ii)). */
  insuranceCoverPct: number;
  /** Drafts at (:42C:), e.g. "90 DAYS AFTER SIGHT"; null = not stated. */
  tenor: string | null;
}

export const DEFAULT_PRESENTATION_DAYS = 21;
export const DEFAULT_INSURANCE_COVER_PCT = 110;

/** One key field of a document, as the form shows it and the engine reads it. */
export interface FieldSpec { key: string; label: string; kind: "text" | "date" | "amount" | "currency" | "quantity" | "unit" | "boolean" | "longtext"; required?: boolean }

const T = (key: string, label: string, kind: FieldSpec["kind"] = "text", required = false): FieldSpec => ({ key, label, kind, required });

/** The key fields of each document type (typed; stored as jsonb on each document version). */
export const DOCUMENT_FIELDS: Record<DocumentType, FieldSpec[]> = {
  letter_of_credit: [],
  commercial_invoice: [T("invoiceNumber", "Invoice number", "text", true), T("invoiceDate", "Invoice date", "date"), T("seller", "Seller", "text", true), T("buyer", "Buyer", "text", true),
    T("currency", "Currency", "currency", true), T("amount", "Amount", "amount", true), T("quantity", "Quantity", "quantity"), T("quantityUnit", "Quantity unit", "unit"),
    T("goodsDescription", "Goods description", "longtext"), T("lcNumber", "Credit number quoted")],
  bill_of_lading: [T("blNumber", "B/L number", "text", true), T("electronicBlRef", "Electronic B/L reference"), T("carrier", "Carrier"), T("shipper", "Shipper"), T("consignee", "Consignee"),
    T("onBoardDate", "Shipped on board date", "date"), T("portOfLoading", "Port of loading"), T("portOfDischarge", "Port of discharge"), T("portOfTranshipment", "Port of transhipment"),
    T("vessel", "Vessel"), T("quantity", "Quantity", "quantity"), T("quantityUnit", "Quantity unit", "unit"), T("goodsDescription", "Goods description", "longtext")],
  packing_list: [T("reference", "Reference"), T("seller", "Seller"), T("packages", "Packages"), T("quantity", "Quantity", "quantity"), T("quantityUnit", "Quantity unit", "unit"), T("goodsDescription", "Goods description", "longtext")],
  certificate_of_origin: [T("certificateNumber", "Certificate number"), T("issuer", "Issued by"), T("exporter", "Exporter"), T("consignee", "Consignee"), T("countryOfOrigin", "Country of origin"),
    T("quantity", "Quantity", "quantity"), T("quantityUnit", "Quantity unit", "unit"), T("goodsDescription", "Goods description", "longtext")],
  insurance_certificate: [T("certificateNumber", "Certificate number"), T("insurer", "Insurer"), T("insured", "Insured"), T("issueDate", "Issue (effective) date", "date"),
    T("currency", "Currency", "currency", true), T("insuredAmount", "Insured amount", "amount", true), T("portOfLoading", "From (port of loading)"), T("portOfDischarge", "To (port of discharge)"),
    T("goodsDescription", "Goods description", "longtext")],
  inspection_certificate: [T("certificateNumber", "Certificate number"), T("inspector", "Inspection company"), T("inspectionDate", "Inspection date", "date"), T("quantity", "Quantity", "quantity"),
    T("quantityUnit", "Quantity unit", "unit"), T("goodsDescription", "Goods description", "longtext"), T("result", "Result")],
  bill_of_exchange: [T("draftNumber", "Draft number"), T("issueDate", "Issue date", "date"), T("drawer", "Drawer"), T("drawee", "Drawee"), T("currency", "Currency", "currency", true),
    T("amount", "Amount", "amount", true), T("tenor", "Tenor (e.g. 90 days after sight)")],
};

export type DocFields = Record<string, string>;
export interface PresentedDocument { id?: string; type: DocumentType; version?: number; fields: DocFields }

export const SEVERITIES = ["high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** One side of a finding: where the value comes from (the credit or a document), which field, what it says. */
export interface FindingSide { source: "lc" | DocumentType; field: string; label: string; value: string | null }

/** A POSSIBLE discrepancy. Never a compliance decision: an examiner accepts or rejects it. */
export interface Finding { code: string; severity: Severity; message: string; a: FindingSide; b: FindingSide }
