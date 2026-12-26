/**
 * B224 (mockup 02-transactions, where "From" reads "Lumen Retail" for a matched payment and "0x8904…dba4" for an
 * unidentified one): the list names who paid only when the engine matched the payment to its invoice and a source
 * names that invoice's customer (the same rule as the detail panel title, B223). Anything else keeps the sender
 * address, so a suggestion, an exception or an unknown sender is never said to come from a customer.
 */
const NAMES_PAYER = new Set(["matched", "matched_with_difference"]);
export const mayNamePayer = (decision: string) => NAMES_PAYER.has(decision);
export const fromNamesPayer = (customer: string | null | undefined, decision: string): string | null =>
  (customer?.trim() && mayNamePayer(decision) ? customer.trim() : null);
