/** One row of Pilot metrics > "Reviewed sample", as the screen holds it (B154). */
export interface PilotSampleCsvInput {
  orderId: string;
  decision: string;
  ruleId: string | null;
  reviews: readonly { verdict: string; name: string }[];
}

export const PILOT_SAMPLE_CSV_HEADER = ["payment", "explanation", "rule", "reviewed", "correct", "wrong", "reviews"] as const;

/** The screen's words for the two decisions the sample can hold (the same words as the Explanation chip). */
export const DECISION_WORDS: Record<string, string> = { matched: "Matched", matched_with_difference: "Matched with difference" };

/**
 * Pilot metrics > Reviewed sample "Export CSV" (B154): one row per sampled automatic match in the screen's order, the
 * screen's explanation words, the engine rule, whether anyone reviewed it, the count of "correct" and "wrong" reviews and
 * each review as "<verdict> <name>" joined by " · " (as the screen shows it). Never a payment amount or customer: the
 * file is the review record, the evidence is on the payment page. Cells are made safe for a spreadsheet by the caller.
 */
export function pilotSampleCsvRows(rows: readonly PilotSampleCsvInput[]): string[][] {
  return [[...PILOT_SAMPLE_CSV_HEADER], ...rows.map((r) => {
    const correct = r.reviews.filter((x) => x.verdict === "correct").length;
    const wrong = r.reviews.filter((x) => x.verdict === "wrong").length;
    return [
      r.orderId, DECISION_WORDS[r.decision] ?? r.decision, r.ruleId ?? "", r.reviews.length ? "yes" : "no",
      String(correct), String(wrong), r.reviews.map((x) => `${x.verdict} ${x.name}`).join(" · "),
    ];
  })];
}
