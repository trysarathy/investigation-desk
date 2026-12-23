import { describe, expect, it } from "vitest";
import { POSTINGS_CSV_HEADER, POSTING_STATUS, postingPartLabel, postingsCsvRows, type PostingCsvInput } from "../src/lib/clearline/merchant/ledger-postings-view";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B145: Ledger > Posting log "Export CSV". Fictional postings only. */
const posting = (o: Partial<PostingCsvInput>): PostingCsvInput => ({
  id: "lp-1", proposalId: "JP-ENT-1-2026-12-001", entityId: "ENT-1", status: "posted", errorCode: null, error: null, attempts: 1,
  postingRulesVersion: "2026-12-08", updatedAt: "2026-12-22T03:00:00.000Z", postedAt: "2026-12-22T03:00:00.000Z", reversedAt: null,
  parts: [{ kind: "payment", ref: "INV-7", amount: "120.00", externalId: "pay-1" }, { kind: "manual_journal", ref: "JP-ENT-1-2026-12-001", amount: "2.50", externalId: "mj-1" }],
  reversal: [], ...o,
});

describe("posting log CSV", () => {
  it("lists postings in the order given, in the screen's words, with Xero ids, tries and ids", () => {
    const [head, ...rows] = postingsCsvRows([
      posting({ id: "lp-2", status: "refused", errorCode: "xero_lock_date", error: "Xero's lock date is after this payment's date.", attempts: 2, postedAt: null,
        parts: [{ kind: "payment", ref: "INV-9", amount: "80.00", externalId: null }], updatedAt: "2026-12-23T01:00:00.000Z" }),
      posting({}),
    ]);
    expect(head).toEqual([...POSTINGS_CSV_HEADER]);
    expect(rows.map((r) => r.at(-1))).toEqual(["lp-2", "lp-1"]);
    expect(rows[0]).toEqual(["2026-12-23T01:00:00.000Z", "ENT-1", "JP-ENT-1-2026-12-001", "Not posted", "Payment of INV-9 80.00: not yet", "0", "",
      "Xero's lock date is after this payment's date.", "xero_lock_date", "2", "2026-12-08", "", "", "lp-2"]);
    expect(rows[1][4]).toBe("Payment of INV-7 120.00: pay-1 | Manual journal (draft in Xero) 2.50: mj-1");
    expect(rows[1][5]).toBe("2");
  });
  it("says how many records were taken back, and Nothing when no record was made", () => {
    const [, back, none] = postingsCsvRows([
      posting({ status: "posted", reversal: [{ idempotencyKey: "k", ledgerStatus: "VOIDED", at: "2026-12-23T00:00:00.000Z" }] }),
      posting({ status: "failed", parts: [], postedAt: null }),
    ]);
    expect(back[3]).toBe("Posted");
    expect(back[6]).toBe("1 of 2");
    expect(none[4]).toBe("Nothing");
    expect(none[3]).toBe("Failed");
  });
  it("uses the same status words as the screen for every status, and keeps an unknown status as stored", () => {
    for (const [k, v] of Object.entries(POSTING_STATUS)) expect(postingsCsvRows([posting({ status: k })])[1][3]).toBe(v.label);
    expect(Object.keys(POSTING_STATUS).sort()).toEqual(["failed", "partly_posted", "posted", "refused", "reversed", "sending"]);
    expect(postingsCsvRows([posting({ status: "new_state" })])[1][3]).toBe("new_state");
    expect(postingPartLabel({ kind: "manual_journal", ref: "x", amount: "1.00", externalId: null })).toBe("Manual journal (draft in Xero) 1.00: not yet");
  });
  it("a reason that starts like a formula is made safe by the cell writer the export uses", () => {
    const row = postingsCsvRows([posting({ error: "=HYPERLINK(\"x\")" })])[1];
    expect(draftCell(row[7]).startsWith("=")).toBe(false);
  });
});
