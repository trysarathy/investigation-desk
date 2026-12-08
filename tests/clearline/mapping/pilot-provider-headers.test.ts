import { describe, expect, it } from "vitest";
import { suggestMapping } from "@/lib/clearline/mapping/suggest";

// A typical stablecoin provider export (the sample file a pilot downloads from Get started)
const HEADERS = ["Order Ref", "Quote", "Amount Quoted", "Amount Received", "Asset", "Chain", "Tx Hash", "From", "Status", "Settled In",
  "Created (SGT)", "Payment ID", "Payment Link", "Deposit Address", "Rate", "Quoted Rate", "Rate Source", "Quote Expires (SGT)", "Credited (SGD)"];

describe("pilot: column suggestions for a common provider export", () => {
  const p = suggestMapping(HEADERS, "provider_export").proposal;
  it("'Credited (SGD)' is the credited fiat amount, not 'Settled In'", () => {
    expect(p.credited_fiat?.header).toBe("Credited (SGD)");
  });
  it("'Settled In' (a payout batch reference) is the settlement batch", () => {
    expect(p.batch_id?.header).toBe("Settled In");
  });
  it("'Chain' is the network and no column is offered as the token contract (the form then proposes working it out)", () => {
    expect(p.network?.header).toBe("Chain");
    expect(p.token_contract).toBeUndefined();
  });
});
