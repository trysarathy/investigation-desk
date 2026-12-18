/**
 * WOW 1 first-close progress events and their plain sentences. No engine import, so the page bundle stays light.
 */
export type FirstCloseEvent =
  | { stage: "reading_transfers"; network: string; transfers: number }
  | { stage: "found_invoices"; invoices: number; entities: number }
  | { stage: "matching"; entity: string; done: number; of: number }
  | { stage: "done"; summary: FirstCloseSummary };

export interface FirstCloseSummary {
  invoices: number;
  transfers: number;
  /** Closed by the engine with no difference, or with a difference inside policy. */
  matched: number;
  /** Held for a person: ranked candidates, never auto-closed. */
  review: number;
  exceptions: number;
  /** Matched ÷ invoices, as a floor in tenths of a percent, so it never reads 100.0% with anything open. */
  matchedPctTenths: number;
  elapsedMs: number;
}


const NETWORK_NAME: Record<string, string> = { ethereum: "Ethereum", tron: "Tron", polygon: "Polygon", base: "Base", arbitrum: "Arbitrum", bsc: "BNB Chain" };
const fmt = (n: number) => n.toLocaleString("en-GB");

/** One plain sentence for each event, for the live progress list. */
export function firstCloseEventText(e: FirstCloseEvent): string {
  switch (e.stage) {
    case "reading_transfers": return `Read ${fmt(e.transfers)} stablecoin transfers on ${NETWORK_NAME[e.network] ?? e.network}.`;
    case "found_invoices": return `Found ${fmt(e.invoices)} invoices across ${fmt(e.entities)} ${e.entities === 1 ? "company" : "companies"}.`;
    case "matching": return `Matched payments to invoices for ${e.entity} (${e.done} of ${e.of}).`;
    case "done": {
      const s = e.summary;
      return `Done: ${fmt(s.matched)} of ${fmt(s.invoices)} invoices matched (${Math.floor(s.matchedPctTenths / 10)}.${s.matchedPctTenths % 10}%), ${fmt(s.review)} for review, ${fmt(s.exceptions)} exceptions.`;
    }
  }
}
