import "server-only";
/**
 * v4 M4 "Try with a real wallet": a signed-in member pastes one public address and sees the stablecoin transfers it
 * really received. Read-only on chain; saves nothing and reads no workspace data, so real transfers never mix with a
 * demo workspace's sample data. Only the live client is used (CLEARLINE_CHAIN_LIVE=1 with read keys): a recording is
 * never shown as a real wallet, and without live reads the request is refused in plain words.
 */
import { z } from "zod";
import { BudgetedChainClient, LIVE_REQUEST_TIMEOUT_MS, liveChainClientFromEnv, type VerifyChainClient } from "@/lib/clearline/merchant/chain";
import { NETWORK_READ_SPECS, networkFlagOn } from "@/lib/clearline/merchant/chain/networks";
import type { NetworkId } from "@/lib/clearline/merchant/types";
import { isTryDays, tryWalletResult } from "@/lib/clearline/onboarding/try-wallet";
import { detectWallet } from "@/lib/clearline/onboarding/wallets";
import type { RunLimiter } from "./first-close-own";
import { json } from "./http";

const Body = z.object({ address: z.string().max(200), days: z.number().refine(isTryDays) }).strict();
/** One read may use the whole time; the networks are read side by side. The route's maxDuration is 60 s. */
export const TRY_BUDGET = { totalMs: 45_000, callMs: 45_000 };
export const TRY_NOT_CONFIGURED = "Reading real wallets is not switched on here yet. Nothing was read.";
export const TRY_TOO_MANY = "You have read several wallets in the last hour. Try again in an hour.";
const EVM = ["base", "polygon", "arbitrum_one"] as const;

export function tryWalletClientFromEnv(env: NodeJS.ProcessEnv = process.env): VerifyChainClient | null {
  if (env.CLEARLINE_CHAIN_LIVE !== "1") return null;
  return liveChainClientFromEnv(env, { timeoutMs: LIVE_REQUEST_TIMEOUT_MS, callTimeoutMs: 20_000 }); // leaves a second provider time to answer
}

/** A 0x address exists on every EVM chain: read those switched on here, and name the others. */
export function networksToRead(kind: "ethereum" | "tron", env: Record<string, string | undefined>): { read: NetworkId[]; notRead: NetworkId[] } {
  if (kind === "tron") return { read: ["tron"], notRead: [] };
  const on = (n: (typeof EVM)[number]) => networkFlagOn(n, env) && !!env[NETWORK_READ_SPECS[n].primaryEnv];
  return { read: ["ethereum", ...EVM.filter(on)], notRead: EVM.filter((n) => !on(n)) };
}

export async function tryWalletResponse(body: unknown, client: VerifyChainClient | null, allowRun: RunLimiter, o: { now?: number; env?: Record<string, string | undefined> } = {}): Promise<Response> {
  const refuse = (status: number, code: string, message: string) => json(status, { error: { code, message } });
  const parsed = Body.safeParse(body);
  if (!parsed.success) return refuse(400, "BAD_REQUEST", "Send one wallet address and a period of 7, 30 or 90 days.");
  const w = detectWallet(parsed.data.address);
  if ("message" in w) return refuse(400, "NOT_A_WALLET", w.message);
  if (!client || client.mode === "none") return refuse(503, "CHAIN_NOT_CONFIGURED", TRY_NOT_CONFIGURED);
  // counted before the first chain read, so a refused run never spends the provider's quota
  if (!(await allowRun())) return refuse(429, "TOO_MANY_RUNS", TRY_TOO_MANY);
  const to = o.now ?? Date.now(), days = parsed.data.days, from = to - days * 86_400_000;
  const { read, notRead } = networksToRead(w.network, o.env ?? process.env);
  const budgeted = new BudgetedChainClient(client, TRY_BUDGET);
  const reads = await Promise.all(read.map(async (network) => ({ network, outcome: await budgeted.incoming(network, w.address, from, to) })));
  return json(200, tryWalletResult({ address: w.address, days, from: new Date(from).toISOString(), to: new Date(to).toISOString(), reads, notRead }));
}
