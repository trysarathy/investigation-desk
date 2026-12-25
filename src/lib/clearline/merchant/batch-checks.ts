/**
 * The settlement batch's tie-out checks in plain words: [when it holds, when it fails]. One list for the Batch screen
 * (batch-view.ts) and the exception reason the engine writes when a batch does not tie (reconcile.ts, B200), so a
 * customer never reads a check's code name such as "netEqualsBankLine".
 */
export const BATCH_CHECK_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  linesEqualGross: ["The payments in the batch add up to its gross, to the cent.", "The payments in the batch do not add up to its gross."],
  bridgeEqualsGross: ["Every amount between your day and the gross is explained.", "Part of the gross is not explained by your day's payments."],
  grossLessFeesRefundsEqualsNet: ["Gross − fees − refunds = net, to the cent.", "Gross − fees − refunds does not equal the net."],
  netEqualsBankLine: ["The bank credit equals the net, to the cent.", "No bank credit equals the net."],
  noUnexplained: ["Nothing is unexplained.", "Some amount is unexplained."],
  perPaymentLines: ["The per-payment settlement file agrees with the batch.", "The per-payment settlement file disagrees with the batch."],
  currencyAgrees: ["Every payment and the bank credit are in the batch's currency.", "A payment or the bank credit is in another currency; nothing is converted to tie."],
  bankLineSingleUse: ["This bank credit settles this batch only.", "This bank credit is already used by another batch."],
};

/** The failed checks as sentences, in the checks' order; a check with no words is told as one general sentence. */
export function failedBatchChecks(checks: Readonly<Record<string, unknown>>): string {
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  const known = failed.filter((k) => BATCH_CHECK_WORDS[k]).map((k) => BATCH_CHECK_WORDS[k][1]);
  if (known.length < failed.length) known.push("Another of its checks fails.");
  return known.length ? known.join(" ") : "One of its checks fails.";
}
