import { describe, expect, it } from "vitest";
import { WEBHOOK_TRIES_CSV_HEADER, webhookTriesCsvRows } from "../src/lib/clearline/api-v1/webhook-events";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B143: Developers > Recent deliveries "Export CSV". Fictional endpoints only. */
const row = { at: "2026-12-23T05:41:07.123Z", event: "payment.matched", endpointId: "e1", url: "https://ops.example.com/hooks/clearline?token=fictional-secret", deliveryId: "d1", attempt: 1, status: 200, error: null, ms: 84, state: "sent", nextAt: null };

describe("webhook deliveries CSV", () => {
  it("has the screen's columns, the full UTC time and the result in words", () => {
    const [head, ...body] = webhookTriesCsvRows([row, { ...row, attempt: 2, status: 503, state: "waiting", nextAt: "2026-12-23T05:46:07.000Z" }, { ...row, attempt: 3, status: null, error: "timeout", ms: 5000, state: "failed" }]);
    expect(head).toEqual([...WEBHOOK_TRIES_CSV_HEADER]);
    expect(body).toEqual([
      ["2026-12-23T05:41:07.123Z", "payment.matched", "ops…/clearline", "e1", "d1", "1", "200", "200 · 84 ms", "84", "sent", ""],
      ["2026-12-23T05:41:07.123Z", "payment.matched", "ops…/clearline", "e1", "d1", "2", "503", "503", "84", "waiting", "2026-12-23T05:46:07.000Z"],
      ["2026-12-23T05:41:07.123Z", "payment.matched", "ops…/clearline", "e1", "d1", "3", "", "No answer in 5 s", "5000", "failed", ""],
    ]);
  });

  it("never writes the endpoint's full address, so a token in its path or query stays out of the file", () => {
    const line = webhookTriesCsvRows([row]).flat().join(",");
    expect(line).not.toContain("ops.example.com");
    expect(line).not.toContain("fictional-secret");
  });

  it("an empty log is the header alone, and every cell is made safe for a spreadsheet", () => {
    expect(webhookTriesCsvRows([])).toEqual([[...WEBHOOK_TRIES_CSV_HEADER]]);
    expect(draftCell("=1+1")).not.toBe("=1+1");
  });
});
