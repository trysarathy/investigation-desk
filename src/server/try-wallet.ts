import "server-only";
/**
 * v4 M4 "Try with a real wallet": a signed-in member pastes one public address and sees the stablecoin transfers it
 * really received. Read-only on chain; saves nothing and reads no workspace data, so real transfers never mix with a
 * demo workspace's sample data. Only the live client is used (CLEARLINE_CHAIN_LIVE=1 with read keys): a recording is
 * never shown as a real wallet, and without live reads the request is refused in plain words.
 */
import { z } from "zod";
import { BudgetedChainClient, LIVE_REQUEST_TIMEOUT_MS, liveChainClientFromEnv, type VerifyChainClient } from "@/lib/clearline/merchant/chain";
import type { NetworkId } from "@/lib/clearline/merchant/types";
import { isTryDays, tryWalletResult } from "@/lib/clearline/onboarding/try-wallet";
import { detectWallet } from "@/lib/clearline/onboarding/wallets";
import type { RunLimiter } from "./first-close-own";
import { json } from "./http";
import { take } from "./rate-limit";

const Body = z.object({ address: z.string().max(200), days: z.number().refine(isTryDays) }).strict();
/** One read may use the whole time; The route's maxDuration is 60 s. */
export const TRY_BUDGET = { totalMs: 45_000, callMs: 45_000 };
export const TRY_NOT_CONFIGURED = "Reading real wallets is not switched on here yet. Nothing was read.";
export const TRY_TOO_MANY = "You have read several wallets in the last hour. Try again in an hour.";
/** v4 P2: what a public demo visitor reads when a limit is hit. Refused before any chain read. */
export const TRY_DEMO_TOO_MANY = "The demo reads a few wallets per visitor each hour, and that limit has been reached. Try again in an hour, or create your own workspace to read more.";
/** Per network, then per demo session, then over all visitors: one visitor's refusals never use up everyone's share. */
export function demoWalletLimiter(sessionId: string, ip: string | null): RunLimiter {
  return async () => (await take("public_demo_wallet_ip", ip)) && (await take("public_demo_wallet_session", sessionId)) && (await take("public_demo_wallet_all", "all"));
}
export function tryWalletClientFromEnv(env: NodeJS.ProcessEnv = process.env): VerifyChainClient | null {
  if (env.CLEARLINE_CHAIN_LIVE !== "1") return null;
  return liveChainClientFromEnv(env, { timeoutMs: LIVE_REQUEST_TIMEOUT_MS, callTimeoutMs: 20_000 }); // leaves a second provider time to answer
}

/**
 * A 0x address exists on every EVM chain, but only Ethereum can be read here within a minute. The reader asks for 2,000
 * blocks at a time and Base makes five blocks a second since 5 Nov 2026 (https://docs.base.org/upgrades/denim/200ms-blocks),
 * so one day of Base alone is over 200 requests. The page names these chains as not read until M1's saved cursor covers them.
 */
export const networksToRead = (kind: "ethereum" | "tron"): { read: NetworkId[]; notRead: NetworkId[] } =>
  kind === "tron" ? { read: ["tron"], notRead: [] } : { read: ["ethereum"], notRead: ["base", "polygon", "arbitrum_one"] };

export async function tryWalletResponse(body: unknown, client: VerifyChainClient | null, allowRun: RunLimiter, o: { now?: number; tooMany?: string } = {}): Promise<Response> {
  const refuse = (status: number, code: string, message: string) => json(status, { error: { code, message } });
  const parsed = Body.safeParse(body);
  if (!parsed.success) return refuse(400, "BAD_REQUEST", "Send one wallet address and a period of 1, 7 or 30 days.");
  const w = detectWallet(parsed.data.address);
  if ("message" in w) return refuse(400, "NOT_A_WALLET", w.message);
  // never reached: Solana is not offered here (detectWallet's default), so a Solana address was already a plain sentence
  if (w.network === "solana") return refuse(400, "NOT_A_WALLET", "Try a real wallet reads Ethereum and Tron addresses only.");
  if (!client || client.mode === "none") return refuse(503, "CHAIN_NOT_CONFIGURED", TRY_NOT_CONFIGURED);
  // counted before the first chain read, so a refused run never spends the provider's quota
  if (!(await allowRun())) return refuse(429, "TOO_MANY_RUNS", o.tooMany ?? TRY_TOO_MANY);
  const to = o.now ?? Date.now(), days = parsed.data.days, from = to - days * 86_400_000;
  const { read, notRead } = networksToRead(w.network);
  const budgeted = new BudgetedChainClient(client, TRY_BUDGET);
  const reads = await Promise.all(read.map(async (network) => ({ network, outcome: await budgeted.incoming(network, w.address, from, to) })));
  return json(200, tryWalletResult({ address: w.address, days, from: new Date(from).toISOString(), to: new Date(to).toISOString(), reads, notRead }));
}
