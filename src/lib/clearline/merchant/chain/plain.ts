/**
 * A4: chain-read reasons and run error codes in plain English. The technical text stays stored and shown next to it
 * (for support); these sentences say what happened and what to do. Order matters: the first match wins.
 */
const CHAIN: readonly (readonly [RegExp, string])[] = [
  [/chain data conflicting|disagree|not the same l/i, "Two chain data providers gave different answers. A person checks the transaction in a block explorer before anything is matched."],
  [/s of chain reads were used up/, "This run ran out of time before it reached this payment. Clearline reads it on the next run, or press Re-check chain."],
  [/took longer than|timed out/i, "The chain data provider did not answer in time. Clearline tries again on the next run, or press Re-check chain."],
  [/eth_getLogs needed more than|more than \d+ block lookups/, "This address's history is too long for the chain data provider's current plan to list in one go. Payments the provider file names by transaction are still checked one by one."],
  [/HTTP 429|rate.?limit|too many requests/i, "The chain data provider is limiting how often Clearline may ask. Clearline tries again on the next run."],
  [/HTTP 40[13]|unauthori[sz]ed|forbidden|api key/i, "The chain data provider refused the request. Check the provider URL and key in your settings."],
  [/HTTP 5\d\d|outage|both providers failed|provider error/i, "The chain data provider is not working right now. Clearline tries again on the next run."],
  [/not configured|no reader|no provider/i, "No chain data provider is set up for this network yet."],
];

export function plainChainReason(reason: string): string {
  return CHAIN.find(([re]) => re.test(reason))?.[1] ?? "Clearline could not read the chain for this payment. Nothing is treated as received or missing; it is read again on the next run.";
}

/** A failed run's stored error code (never a message) as a sentence. */
export function plainRunError(code: string | null): string {
  if (!code) return "The run stopped before it finished.";
  if (code.startsWith("ACCESS_")) return "The person this run acts for no longer has access to this entity. Ask an admin to set the daily run again.";
  if (code === "PG_57014") return "The database took too long to answer. Try again in a few minutes.";
  if (code === "PG_40001" || code === "PG_40P01") return "Another run was changing the same payments at the same time. Run it again.";
  if (code.startsWith("PG_")) return "The database refused part of the run's work. Try again; if it fails again, contact support with the time of the run.";
  if (code === "INVALID_REQUEST") return "The run was asked for with something missing or wrong. Start it again from this page.";
  if (code === "INTERNAL") return "Something went wrong inside Clearline. Try again; if it fails again, contact support with the time of the run.";
  return "The run stopped before it finished. Try again; if it fails again, contact support with the time of the run.";
}
