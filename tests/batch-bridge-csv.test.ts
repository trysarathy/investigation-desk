import { describe, expect, it } from "vitest";
import { BATCH_BRIDGE_CSV_HEADER, batchBridgeCsvRows, type BridgeCsvLine } from "../src/lib/clearline/merchant/batch-bridge-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B149: Batch bridge "Export CSV". Fictional bridge only. */
const line = (o: Partial<BridgeCsvLine>): BridgeCsvLine => ({ kind: "gross", label: "Gross", amountMinor: "4012345", orderIds: [], reason: "Sum of the batch's lines.", ...o });
const label = (t: string) => ({ provider_fee: "Provider fee" })[t] ?? t;

describe("batch bridge CSV", () => {
  it("lists the steps in order with exact decimals, the difference words and every payment", () => {
    const [head, ...rows] = batchBridgeCsvRows("B-1", "SGD", [
      line({ kind: "merchant_day", label: "Merchant's day" }),
      line({ kind: "provider_fee", label: "Provider fee", amountMinor: "-12034", orderIds: ["BK-1", "BK-2", "BK-3"], differenceType: "provider_fee", reason: "Fee per the report." }),
    ], label);
    expect(head).toEqual([...BATCH_BRIDGE_CSV_HEADER]);
    expect(rows[0]).toEqual(["B-1", "Merchant's day", "merchant_day", "", "40123.45", "SGD", "", "Sum of the batch's lines."]);
    expect(rows[1]).toEqual(["B-1", "Provider fee", "provider_fee", "Provider fee", "-120.34", "SGD", "BK-1 | BK-2 | BK-3", "Fee per the report."]);
  });
  it("keeps amounts beyond 2^53 exact; an unknown difference keeps its code; no steps is the header alone", () => {
    expect(batchBridgeCsvRows("B-1", "USD", [line({ amountMinor: "90071992547409930001", differenceType: "new_kind" })], label)[1].slice(3, 5)).toEqual(["new_kind", "900719925474099300.01"]);
    expect(batchBridgeCsvRows("B-1", "USD", [], label)).toEqual([[...BATCH_BRIDGE_CSV_HEADER]]);
  });
  it("a reason that looks like a formula is made safe for a spreadsheet", () => {
    expect(draftCell(batchBridgeCsvRows("B-1", "SGD", [line({ reason: "=cmd()" })], label)[1][7]).startsWith("\"'=")).toBe(true);
  });
});
