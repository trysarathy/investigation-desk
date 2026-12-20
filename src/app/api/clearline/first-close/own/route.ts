/**
 * POST /api/clearline/first-close/own {wallets, period}: WOW 1 "Run on my data", chain half (src/server/first-close-own.ts).
 * Exact Origin and a signed-in session (chain reads spend the workspace's provider quota); read-only; saves nothing.
 * Runs that would read the chain are limited per account and per network (src/server/first-close-limit.ts, B33).
 */
import { clientIp } from "@/server/client-ip";
import { jsonBody, sessionFrom } from "@/server/control-http";
import { firstCloseRunLimiter } from "@/server/first-close-limit";
import { errorResponse, sameOriginOrNull } from "@/server/http";
import { ownWalletsClientFromEnv, ownWalletsResponse } from "@/server/first-close-own";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const csrf = sameOriginOrNull(req);
  if (csrf) return csrf;
  try {
    const session = await sessionFrom(req);
    const limiter = firstCloseRunLimiter(session.principal.userId, clientIp(req.headers));
    return await ownWalletsResponse(await jsonBody(req), ownWalletsClientFromEnv(), limiter);
  } catch (e) { return errorResponse(e); }
}
