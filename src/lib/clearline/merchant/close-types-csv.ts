import { FIAT_DECIMALS } from "./config";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";
import type { ExceptionGroup } from "./close-cockpit";

export const CLOSE_TYPES_CSV_HEADER = ["entity", "month", "type", "currency", "open", "amount_to_explain", "without_known_value", "owners", "exceptions"] as const;

/**
 * Close > "Open exceptions by type" "Export CSV" (B159): one row per type in the order given (the screen's order), the
 * screen's type words, the open count, the amount still to explain as an exact decimal in the entity's currency (never
 * through a float), how many have no known value (the screen's "+ N without a known value"), the owners as the screen
 * joins them, and the exception ids behind the row joined by a space. Cells are made safe for a spreadsheet by the caller.
 */
export function closeTypesCsvRows(entityId: string, month: string, currency: string, groups: readonly Pick<ExceptionGroup, "label" | "count" | "valueMinor" | "valueUnknown" | "owners" | "ids">[]): string[][] {
  const money = (minor: string) => baseUnitsToDecimal(minor, FIAT_DECIMALS[currency as FiatCurrency] ?? 2);
  return [[...CLOSE_TYPES_CSV_HEADER], ...groups.map((g) => [
    entityId, month, g.label, currency, String(g.count), money(g.valueMinor), String(g.valueUnknown), g.owners.join(", "), g.ids.join(" "),
  ])];
}
