import { exceptionTypeLabel } from "./close-cockpit";

/** The queue's longer names, cut to what fits a chip in the list; the meaning stays the same. */
const SHORT: Readonly<Record<string, string>> = {
  "Unexplained difference": "Unexplained", "Batch does not tie to the bank": "Batch not tied", "Settlement batch missing": "Batch missing", "Held by the provider": "Held by provider",
  "Provider claim with no transfer": "Claim with no transfer",
};

/**
 * B307: a queue type name cut to what fits one line (a status chip on Transactions, a row of the Overview's
 * "Exceptions by type", mockup 01: "Underpayment", "Wrong chain"). The meaning stays the same; the full name is kept for a tooltip.
 */
export function shortExceptionLabel(label: string): string {
  return SHORT[label] ?? label.replace(/ beyond policy$/, "");
}

/**
 * v4 M3b (mockup 02-transactions, Status column): a payment that is not closed says what is wrong ("Underpaid", "Wrong
 * network", "Unknown token") instead of only "Exception". The words are the exception queue's own type names (four of them
 * shortened), so both screens call the same thing by the same name; the engine's decision is unchanged and is still read out beside it.
 * Null when the decision itself is the best word: a matched payment, or an exception whose rule has no short name.
 */
export function txCause(decision: string, ruleId: string): string | null {
  if (decision !== "exception" && decision !== "suggested_for_review") return null;
  const label = exceptionTypeLabel(ruleId);
  if (label === ruleId) return decision === "suggested_for_review" ? "Needs review" : null;
  return shortExceptionLabel(label);
}

/**
 * The columns shown first on Transactions: the approved mockup's ten, with the invoice number first because it names
 * the row. The rest (invoice amount, clear line, entity, the chain, provider, bank and ledger verdicts, differences, age) are one
 * click away under "Columns", and the row's detail panel shows them all.
 */
export const TX_DEFAULT_COLUMNS = ["order", "time", "network", "token", "tx", "from", "to", "amount", "finality", "explanation"] as const;
