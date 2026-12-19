import "server-only";
/**
 * WOW 1 "Run on my data" (Step 6): reads the signed-in person's pasted wallets for one month and streams what was read.
 * Read-only on chain; saves nothing; no tenant data is touched. Matching needs the invoices confirmed on the upload
 * page, so the summary says that instead of inventing matches. The chain client is the gated live client
 * (CLEARLINE_CHAIN_LIVE=1 with read keys); without it the request is refused with a plain sentence, never faked.
 */
import { performance } from "node:perf_hooks";
import { z } from "zod";
import type { ChainClient } from "@/lib/clearline/merchant/adapters/chain";
import { DEFAULT_CHAIN_BUDGET, LIVE_REQUEST_TIMEOUT_MS, liveChainClientFromEnv } from "@/lib/clearline/merchant/chain";
import { monthPeriod, readOwnWallets, type OwnWalletEvent } from "@/lib/clearline/onboarding/own-wallets";
import { parseWallets } from "@/lib/clearline/onboarding/wallets";
import { json, progressStream } from "./http";

export const OwnRunBody = z.object({ wallets: z.string().max(10_000), period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).strict();

export const CHAIN_NOT_CONFIGURED = "Reading your own wallets is not switched on for this workspace yet (no chain data provider is configured). The demo company still runs.";

/** The live client, or null when chain reads are not configured here. */
export function ownWalletsClientFromEnv(env: NodeJS.ProcessEnv = process.env): ChainClient | null {
  if (env.CLEARLINE_CHAIN_LIVE !== "1") return null;
  return liveChainClientFromEnv(env, { timeoutMs: LIVE_REQUEST_TIMEOUT_MS, callTimeoutMs: DEFAULT_CHAIN_BUDGET.callMs });
}

export const TOO_MANY_RUNS = "You have read your wallets several times in the last hour. Try again in an hour, or run the demo company now.";

/** Asked once per run that would read the chain: true lets it go (and counts it), false refuses it. */
export type RunLimiter = () => Promise<boolean>;

export async function ownWalletsResponse(body: unknown, client: ChainClient | null, allowRun: RunLimiter = async () => true): Promise<Response> {
  const parsed = OwnRunBody.safeParse(body);
  if (!parsed.success) return json(400, { error: { code: "BAD_REQUEST", message: "Send the pasted wallets and a month as YYYY-MM." } });
  const { wallets, problems } = parseWallets(parsed.data.wallets);
  if (!wallets.length) return json(400, { error: { code: "NO_WALLETS", message: problems.length ? "None of the pasted lines is a wallet Clearline can read. Fix the lines marked “Check this” and run again." : "Paste at least one wallet address first." } });
  if (!client) return json(503, { error: { code: "CHAIN_NOT_CONFIGURED", message: CHAIN_NOT_CONFIGURED } });
  if (!(await allowRun())) return json(429, { error: { code: "TOO_MANY_RUNS", message: TOO_MANY_RUNS } });
  const period = monthPeriod(parsed.data.period);
  return progressStream<OwnWalletEvent>(async (progress) => {
    let last: OwnWalletEvent | undefined;
    for await (const e of readOwnWallets(client, wallets, period, () => performance.now())) {
      last = e;
      if (e.stage !== "wallets_read") progress(e);
    }
    return json(200, { period, skippedLines: problems.length, summary: last?.stage === "wallets_read" ? last.summary : null, next: "/control/merchant/uploads" });
  });
}
