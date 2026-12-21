import { csvCell } from "../../csv/cell";

/**
 * v4 M3b (mockup 02-transactions, "Export CSV"): the Transactions list as a CSV file, one row per payment, with exactly
 * the rows the list shows for the same filters (status tab, entity, network, token, batch, age, search).
 *
 * - Amounts are exact: token amounts as decimal text from base units (never a float), plus the base units and the
 *   token's decimals so every number can be traced back to the chain. USD only from a recorded rate; otherwise empty
 *   with the reason, never an assumed 1:1 peg.
 * - A payment that arrived in several transfers lists each hash / address separated by " | " in transfer order.
 * - Every text cell goes through csvCell (formula characters neutralised); amount cells are plain decimal text.
 */
export interface TransactionsCsvRow {
  orderId: string;
  entityId: string;
  decision: string;
  invoiceMinor: string | null;
  currency: string;
  pendingTransfers: number;
  ageDays: number;
  differenceTypes: readonly string[];
  transfers: readonly { network: string; txHash: string; symbol: string; from: string | null; to: string; toLabel: string | null }[];
  received: readonly { symbol: string; text: string; baseUnits: string; decimals: number; usd: { usdMinor: string | null; note: string } }[];
}

export const TRANSACTIONS_CSV_HEADER = [
  "order_id", "entity", "status", "finality", "networks", "tx_hashes", "from_addresses", "to_addresses", "to_wallets",
  "token", "amount", "amount_base_units", "decimals", "usd", "usd_source", "invoice_amount", "invoice_currency", "differences", "age_days",
] as const;

const STATUS: Record<string, string> = {
  matched: "Matched", matched_with_difference: "Matched with difference", suggested_for_review: "Needs review", exception: "Exception",
};

const DECIMAL = /^-?\d+(\.\d+)?$/;
/** Exact decimal text stays a plain number cell; anything else is a safe text cell. */
const amount = (s: string) => (DECIMAL.test(s) ? s : csvCell(s));
const join = (xs: readonly (string | null)[]) => xs.map((x) => x ?? "").join(" | ");

/** Minor units (cents) as exact decimal text with 2 places, e.g. "123456" -> "1234.56", "-5" -> "-0.05". */
export const minorToDecimal = (minor: string): string => baseUnitsToDecimal(minor, 2);

/** Base units as exact decimal text with the token's full decimals ("1150000000", 6 -> "1150.000000"); bigint, never a float. */
export function baseUnitsToDecimal(baseUnits: string, decimals: number): string {
  if (!/^-?\d+$/.test(baseUnits) || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error(`Not base units: ${baseUnits}/${decimals}`);
  const v = BigInt(baseUnits);
  const neg = v < 0n;
  const abs = (neg ? -v : v).toString();
  if (decimals === 0) return `${neg ? "-" : ""}${abs}`;
  const digits = abs.padStart(decimals + 1, "0");
  return `${neg ? "-" : ""}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}
const tokenAmount = (x: TransactionsCsvRow["received"][number]) => baseUnitsToDecimal(x.baseUnits, x.decimals);

function line(r: TransactionsCsvRow): string[] {
  const one = r.received.length === 1 ? r.received[0] : null;
  const many = r.received.length > 1;
  const cells: string[] = [
    csvCell(r.orderId), csvCell(r.entityId), csvCell(STATUS[r.decision] ?? r.decision),
    csvCell(r.pendingTransfers > 0 ? `Pending (${r.pendingTransfers})` : r.transfers.length ? "Final" : ""),
    csvCell([...new Set(r.transfers.map((x) => x.network))].join(" | ")),
    csvCell(join(r.transfers.map((x) => x.txHash))), csvCell(join(r.transfers.map((x) => x.from))),
    csvCell(join(r.transfers.map((x) => x.to))), csvCell(join(r.transfers.map((x) => x.toLabel))),
    // several tokens in one payment: each listed, with no single sum (different tokens are never added together)
    csvCell(r.received.map((x) => x.symbol).join(" | ")),
    one ? amount(tokenAmount(one)) : csvCell(many ? r.received.map((x) => `${tokenAmount(x)} ${x.symbol}`).join(" | ") : ""),
    one ? amount(one.baseUnits) : csvCell(many ? r.received.map((x) => x.baseUnits).join(" | ") : ""),
    one ? String(one.decimals) : csvCell(many ? r.received.map((x) => String(x.decimals)).join(" | ") : ""),
    one && one.usd.usdMinor !== null ? amount(minorToDecimal(one.usd.usdMinor)) : csvCell(many ? r.received.map((x) => (x.usd.usdMinor !== null ? minorToDecimal(x.usd.usdMinor) : "")).join(" | ") : ""),
    csvCell(r.received.map((x) => x.usd.note).join(" | ")),
    r.invoiceMinor !== null ? amount(minorToDecimal(r.invoiceMinor)) : "",
    csvCell(r.currency), csvCell(r.differenceTypes.join(" | ")), String(r.ageDays),
  ];
  return cells;
}

/** The CSV text (CRLF line ends, header first). */
export function transactionsCsv(rows: readonly TransactionsCsvRow[]): string {
  return [TRANSACTIONS_CSV_HEADER.join(","), ...rows.map((r) => line(r).join(","))].join("\r\n") + "\r\n";
}
