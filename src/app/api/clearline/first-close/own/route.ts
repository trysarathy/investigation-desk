/**
 * POST /api/clearline/first-close/own {wallets, period}: WOW 1 "Run on my data", chain half (src/server/first-close-own.ts).
 * Exact Origin and a signed-in session (chain reads spend the workspace's provider quota); read-only; saves nothing.
 */
import { jsonBody, sessionFrom } from "@/server/control-http";
import { errorResponse, sameOriginOrNull } from "@/server/http";
import { ownWalletsClientFromEnv, ownWalletsResponse } from "@/server/first-close-own";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const csrf = sameOriginOrNull(req);
  if (csrf) return csrf;
  try {
    await sessionFrom(req);
    return ownWalletsResponse(await jsonBody(req), ownWalletsClientFromEnv());
  } catch (e) { return errorResponse(e); }
}
