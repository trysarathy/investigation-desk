/**
 * v4 P3: a "receipt" is a final transfer to one of the company's own addresses that no provider record claims. It can be
 * matched to an invoice by two people, like a provider payment. This file names it and says how it was valued; pure.
 *
 * Its value is never assumed from the token (1 USDC is not taken as 1 USD): it is the token amount at a rate, either
 * recorded in the workspace or stated by the person who prepares the match, and the approver sees which.
 */
import { fmtFiat, fmtToken, toFiatMinor } from "./amounts";
import type { FiatCurrency } from "./types";

export interface ReceiptRef { network: string; txHash: string; logIndex: number }
export const receiptId = (r: ReceiptRef): string => `onchain:${r.network}:${r.txHash}:${r.logIndex}`;
export function parseReceiptId(id: string): ReceiptRef | null {
  const m = /^onchain:([a-z0-9_]+):(.+):(\d{1,9})$/.exec(id);
  return m ? { network: m[1], txHash: m[2], logIndex: Number(m[3]) } : null;
}

/** Marks a rate a person typed, so it can never pass for one the workspace recorded. */
export const STATED = "Stated by the preparer: ";
export interface ReceiptRate { currency: FiatCurrency; rate: string; source: string; at: string }

export const receiptValue = (baseUnits: bigint, decimals: number, r: ReceiptRate): bigint => toFiatMinor(baseUnits, decimals, r.rate, r.currency);

/** "Valued at 0.9998 USD per USDC (recorded rate, Example Rate Desk, 2026-11-20 00:00 UTC): 1,000.00 USDC = USD 999.80." */
export function explainValue(baseUnits: bigint, decimals: number, symbol: string, r: ReceiptRate): string {
  const stated = r.source.startsWith(STATED);
  const how = stated ? `rate stated by the person who prepared this, source: ${r.source.slice(STATED.length)}` : `recorded rate, ${r.source}, ${r.at.slice(0, 16).replace("T", " ")} UTC`;
  return `Valued at ${r.rate} ${r.currency} per ${symbol} (${how}): ${fmtToken(baseUnits, decimals, symbol)} = ${fmtFiat(receiptValue(baseUnits, decimals, r), r.currency)}.`;
}

/** A short name for a payment in a link: a receipt by its transaction ("transaction 0x12ab…9f3c"), anything else by its own ID. */
export function paymentName(paymentId: string): string {
  const r = parseReceiptId(paymentId);
  return !r ? paymentId : `transaction ${r.txHash.length > 14 ? `${r.txHash.slice(0, 6)}…${r.txHash.slice(-4)}` : r.txHash}`;
}
