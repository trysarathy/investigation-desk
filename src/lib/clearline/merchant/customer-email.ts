/**
 * The draft email behind "Ask the customer" on an exception page (B254). Pure and deterministic: the page passes
 * what Clearline already stores about the payment, this file returns a subject and a plain-text body the person
 * copies into their own email. Clearline never sends it, never stores it and never learns who the customer is,
 * so the greeting and the signature stay as bracketed blanks for the person to fill in. Amounts are exact
 * (minor units or token base units, bigint), never floats. Nothing here is invented: a fact Clearline does not
 * have is left as a bracketed blank, never guessed.
 */
import { formatMinor } from "@/lib/clearline/ingest/decimal";

/** What the email asks; set on the "Ask the customer" option by suggestFix. */
export type CustomerAsk = "short_amount" | "balance_date" | "which_invoice" | "token_sent";

export interface CustomerEmailPayment {
  /** Network name as the screen shows it ("Base", "TRON"). */
  network: string;
  txHash: string;
  /** Token base units as stored, with the token's decimals and symbol. */
  amountBaseUnits: string;
  decimals: number;
  symbol: string;
  /** The date as the screen shows it, in the entity's time zone. */
  when: string;
}
export interface CustomerEmailInput {
  ask: CustomerAsk;
  /** The invoice or order reference; null for a payment no invoice claims. */
  reference: string | null;
  currency: string;
  /** Minor-unit decimals of `currency`. */
  decimals: number;
  invoiceMinor: bigint | null;
  creditedMinor: bigint | null;
  /** The amount still open (short); null when it needs a recorded rate. */
  shortMinor: bigint | null;
  payment: CustomerEmailPayment | null;
}
export interface CustomerEmail { subject: string; body: string }

const BLANK_AMOUNT = "[amount]";

function fiat(minor: bigint | null, currency: string, decimals: number): string {
  if (minor === null || !currency) return BLANK_AMOUNT;
  return `${formatMinor(minor, decimals)} ${currency}`;
}

function paymentLines(p: CustomerEmailPayment | null): string[] {
  if (!p) return ["Payment: [network, transaction hash and date]"];
  let base: bigint | null = null;
  try { base = BigInt(p.amountBaseUnits); } catch { base = null; }
  const amount = base === null ? BLANK_AMOUNT : `${formatMinor(base, p.decimals)} ${p.symbol}`;
  return [`Payment: ${amount} on ${p.network}, ${p.when}`, `Transaction hash: ${p.txHash}`];
}

export function customerEmail(i: CustomerEmailInput): CustomerEmail {
  const ref = i.reference ?? "[invoice number]";
  const pay = paymentLines(i.payment);
  const inv = [`Invoice: ${ref}`, `Invoice amount: ${fiat(i.invoiceMinor, i.currency, i.decimals)}`];
  let subject: string, ask: string[], facts: string[];
  switch (i.ask) {
    case "short_amount":
      subject = `Invoice ${ref}: ${fiat(i.shortMinor, i.currency, i.decimals)} still to pay`;
      facts = [...inv, `Received: ${fiat(i.creditedMinor, i.currency, i.decimals)}`, `Still to pay: ${fiat(i.shortMinor, i.currency, i.decimals)}`, ...pay];
      ask = [`Thank you for your payment against invoice ${ref}. The amount we received is less than the invoice.`,
        `Could you please send the remaining ${fiat(i.shortMinor, i.currency, i.decimals)}, or let us know if you believe the full amount was sent?`];
      break;
    case "balance_date":
      subject = `Invoice ${ref}: when the balance will be paid`;
      facts = [...inv, `Received so far: ${fiat(i.creditedMinor, i.currency, i.decimals)}`, `Balance: ${fiat(i.shortMinor, i.currency, i.decimals)}`, ...pay];
      ask = [`Thank you for your part payment against invoice ${ref}.`, "Could you please let us know when you expect to pay the balance?"];
      break;
    case "which_invoice":
      subject = "Which invoice was this payment for?";
      facts = pay;
      ask = ["We received the payment below but could not tell which invoice it settles.", "Could you please reply with the invoice number it was for?"];
      break;
    case "token_sent":
      subject = `Invoice ${ref}: payment received in a different token`;
      facts = [...inv, ...pay];
      ask = [`We received the payment below against invoice ${ref}, but in a different token from the one on the invoice.`,
        "Could you please confirm that this payment was meant for this invoice, and why it was sent in this token?"];
      break;
  }
  const body = ["Hello [name],", "", ...ask, "", ...facts, "", "Thank you,", "[your name]", "[your company]"].join("\n");
  return { subject, body };
}
