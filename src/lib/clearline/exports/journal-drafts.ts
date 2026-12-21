/**
 * rc7 phase 3b: journal proposals as DRAFT files in a ledger's own manual-journal import layout, for a sandbox /
 * demo company only. Pure. Nothing is posted: the file is for an accountant to review and import by hand into a
 * Xero demo company or a QuickBooks sandbox. Posting rules are unchanged and still pending sign-off
 * (docs/POSTING_RULES.md); every row says so.
 *
 * Layouts [ASSUMPTION: from each tool's published import template, not checked against a live import here]:
 * - Xero "Manual Journals" import: *Narration, *Date (DD/MM/YYYY), Description, *AccountCode, *TaxRate, *Amount
 *   (debit positive, credit negative), TrackingName1, TrackingOption1, TrackingName2, TrackingOption2.
 * - QuickBooks Online "Journal entries" import: Journal No, Journal Date (DD/MM/YYYY), Account, Debits, Credits,
 *   Description, Name, Currency.
 * Account columns carry Clearline's account keys / names: the accountant maps them to the chart of accounts.
 * Xero (docs/POSTING_RULES.md §0, v0.3 draft): approved reconciliations only, posting-rule accounts (or the org's mapped
 * codes), never a journal dated on or before the lock date. QuickBooks: unchanged.
 */
import { FIAT_DECIMALS } from "../merchant/config";
import { MERCHANT_ACCOUNTS } from "../merchant/journal";
import type { FiatCurrency } from "../merchant/types";
import { AMOUNT_TEXT, isFormulaLike } from "../../csv/cell";

export const DRAFT_MARKING = "DRAFT - sandbox/demo company only; posting rules pending sign-off; nothing posted";
export type DraftTool = "xero" | "quickbooks";

export interface DraftJournal {
  id: string; pattern: string; status: string; postingRuleStatus: string; entryDate: string | null; memo: string;
  lines: { side: "debit" | "credit" | string; account: string; amountMinor: string }[];
  /**
   * Whether the reconciliation behind this journal is approved (docs/POSTING_RULES.md §0.6). Computed by the server:
   * every payment it covers is matched with no open exception, and any write-off it waits for is approved.
   * The Xero file takes approved journals only; a journal without this field is not approved.
   */
  approval?: { approved: boolean; reason?: string };
}

/**
 * docs/POSTING_RULES.md §0.2: the engine's accounts → the posting-rule accounts. The five named accounts come first;
 * the others are accounts the rules need that the five do not cover (each one marked for sign-off in §0.2).
 */
export const POSTING_ACCOUNTS: Record<string, { key: string; name: string }> = {
  provider_clearing: { key: "STABLECOIN_CLEARING", name: "Stablecoin Clearing" },
  accounts_receivable: { key: "ACCOUNTS_RECEIVABLE", name: "Accounts Receivable" },
  payment_processing_fees: { key: "PROVIDER_FEES", name: "Provider Fees" },
  unrealised_fx: { key: "FX_GAIN_LOSS", name: "FX Gain/Loss" },
  rounding: { key: "ROUNDING", name: "Rounding" },
  payment_shortfall_expense: { key: "UNDERPAYMENT_WRITE_OFF", name: "Underpayment write-off" },
  customer_overpayments: { key: "CUSTOMER_OVERPAYMENTS", name: "Customer overpayments (liability)" },
  requote_rate_difference: { key: "RATE_DIFFERENCE", name: "Re-quote / rate difference" },
  sales_refunds: { key: "SALES_REFUNDS", name: "Sales refunds" },
  bank: { key: "BANK", name: "Bank" },
  own_wallet_clearing: { key: "STABLECOIN_CLEARING_OWN_WALLET", name: "Stablecoin Clearing (own wallet)" },
};

/** Exact minor units → plain decimal text with the currency's decimals ("596124", SGD → "5961.24"). */
export function plainAmount(minor: bigint, currency: string): string {
  const dp = FIAT_DECIMALS[currency as FiatCurrency];
  if (dp === undefined) throw new Error(`unsupported currency ${currency}`);
  const neg = minor < 0n, abs = neg ? -minor : minor, s = abs.toString().padStart(dp + 1, "0");
  return `${neg ? "-" : ""}${dp ? `${s.slice(0, -dp)}.${s.slice(-dp)}` : s}`;
}
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** One CSV cell: formula characters neutralised (a leading ' for = + - @ text), quotes doubled, line breaks removed. */
export function draftCell(v: string): string {
  let s = v.replace(/[\r\n\u2028\u2029]+/g, " ");
  if (!AMOUNT_TEXT.test(s) && isFormulaLike(s)) s = "'" + s;
  return /[",']|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (rows: string[][]) => rows.map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";

/** Only proposed journals whose posting rules are pending sign-off, each balanced (debits = credits), are drafted. */
export function draftable(journals: DraftJournal[]): DraftJournal[] {
  const out = journals.filter((j) => j.status === "proposed" && j.postingRuleStatus === "pending_sign_off");
  for (const j of out) {
    const sum = j.lines.reduce((s, l) => s + (l.side === "debit" ? 1n : -1n) * BigInt(l.amountMinor), 0n);
    if (sum !== 0n) throw new Error(`journal ${j.id} does not balance`);
  }
  return out;
}

export const XERO_HEADERS = ["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount", "TrackingName1", "TrackingOption1", "TrackingName2", "TrackingOption2"];
export const QBO_HEADERS = ["Journal No", "Journal Date", "Account", "Debits", "Credits", "Description", "Name", "Currency"];

export interface XeroExportOptions {
  /** The ledger's lock date (YYYY-MM-DD): a journal dated on or before it is left out, never re-dated (§0.5). */
  lockDate?: string | null;
  /** The org's Xero account code per engine account (from the account mapping). Unmapped: the posting-rule key. */
  accountCodes?: Record<string, string>;
}
export interface SkippedJournal { id: string; reason: string }

const XERO_EXPORTABLE = ["proposed", "approved"];
const balanceOf = (j: DraftJournal) => j.lines.reduce((s, l) => s + (l.side === "debit" ? 1n : l.side === "credit" ? -1n : 0n) * BigInt(l.amountMinor), 0n);

/**
 * The journals that go into the Xero Manual Journal file: approved reconciliations only (§0.6), proposed or approved
 * (never exported, rejected or superseded), dated, after the lock date, and balanced. An unbalanced journal fails the
 * whole export: it means an engine bug, not a skip. Every other journal left out is listed with its reason.
 */
export function xeroExportable(journals: DraftJournal[], opts: XeroExportOptions = {}): { included: DraftJournal[]; skipped: SkippedJournal[] } {
  const included: DraftJournal[] = [], skipped: SkippedJournal[] = [];
  for (const j of journals) {
    if (!XERO_EXPORTABLE.includes(j.status)) { skipped.push({ id: j.id, reason: `journal is ${j.status}` }); continue; }
    if (!j.approval?.approved) { skipped.push({ id: j.id, reason: j.approval?.reason ?? "reconciliation not approved" }); continue; }
    if (!j.entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(j.entryDate)) { skipped.push({ id: j.id, reason: "no posting date (no block time or bank value date)" }); continue; }
    if (opts.lockDate && j.entryDate <= opts.lockDate) { skipped.push({ id: j.id, reason: `dated ${j.entryDate}, on or before the lock date ${opts.lockDate}` }); continue; }
    if (!j.lines.length || j.lines.some((l) => l.side !== "debit" && l.side !== "credit" || BigInt(l.amountMinor) <= 0n)) throw new Error(`journal ${j.id} has an invalid line`);
    if (balanceOf(j) !== 0n) throw new Error(`journal ${j.id} does not balance`);
    included.push(j);
  }
  return { included, skipped };
}

/** Xero's Manual Journal import file (layout above) from approved reconciliations only, following §0. */
export function xeroManualJournalCsv(journals: DraftJournal[], currency: string, opts: XeroExportOptions = {}): { body: string; journals: number; lines: number; skipped: SkippedJournal[] } {
  const { included, skipped } = xeroExportable(journals, opts);
  const rows: string[][] = [];
  for (const j of included) {
    const date = ddmmyyyy(j.entryDate!);
    // Xero groups rows into one journal by narration and date: the journal id keeps each narration unique.
    const narration = `${DRAFT_MARKING} | ${j.id} | ${j.memo}`.slice(0, 4000);
    for (const l of j.lines) {
      const acct = POSTING_ACCOUNTS[l.account] ?? { key: l.account, name: l.account };
      const code = opts.accountCodes?.[l.account] ?? acct.key;
      const signed = (l.side === "debit" ? 1n : -1n) * BigInt(l.amountMinor);
      rows.push([narration, date, `${acct.name} (${j.pattern})`, code, "Tax Exempt", plainAmount(signed, currency), "", "", "", ""]);
    }
  }
  return { body: csv([XERO_HEADERS, ...rows]), journals: included.length, lines: rows.length, skipped };
}

export function journalDraftCsv(tool: DraftTool, journals: DraftJournal[], currency: string, fallbackDate: string, opts: XeroExportOptions = {}): { body: string; journals: number; lines: number; skipped?: SkippedJournal[] } {
  if (tool === "xero") return xeroManualJournalCsv(journals, currency, opts);
  const js = draftable(journals);
  const rows: string[][] = [];
  for (const [i, j] of js.entries()) {
    const date = ddmmyyyy(j.entryDate ?? fallbackDate);
    const narration = `${DRAFT_MARKING} | ${j.id} | ${j.memo}`.slice(0, 4000);
    for (const l of j.lines) {
      const name = MERCHANT_ACCOUNTS[l.account as keyof typeof MERCHANT_ACCOUNTS] ?? l.account;
      const amount = plainAmount(BigInt(l.amountMinor), currency);
      rows.push([`DRAFT-${i + 1}`, date, name, l.side === "debit" ? amount : "", l.side === "credit" ? amount : "", narration, "", currency]);
    }
  }
  return { body: csv([QBO_HEADERS, ...rows]), journals: js.length, lines: rows.length };
}
