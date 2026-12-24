/**
 * POST /api/control/merchant/wallets/try {address, days}: v4 M4 "Try with a real wallet" (src/server/try-wallet.ts).
 * Exact Origin, a signed-in member who may read the workspace, and the same hourly limit per account and per network as
 * First close, checked before any chain read. Read-only; saves nothing.
 */
import { can } from "@/server/authz";
import { clientIp } from "@/server/client-ip";
import { jsonBody, tenantFrom } from "@/server/control-http";
import { firstCloseRunLimiter } from "@/server/first-close-limit";
import { errorResponse, sameOriginOrNull } from "@/server/http";
import { AccessDenied } from "@/server/tenant";
import { demoContext, demoSessionOf } from "@/server/public-demo";
import { demoWalletLimiter, solanaTryOn, TRY_DEMO_TOO_MANY, tryWalletClientFromEnv, tryWalletResponse } from "@/server/try-wallet";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request): Promise<Response> {
  const csrf = sameOriginOrNull(req);
  if (csrf) return csrf;
  try {
    // v4 P2: a public demo visitor may use this one form (it reads the chain and saves nothing), under its own small limits
    const demo = demoSessionOf(req.headers);
    if (demo) {
      if (!(await demoContext())) throw new AccessDenied(401, "The demo has ended. Open it again.");
      return await tryWalletResponse(await jsonBody(req), tryWalletClientFromEnv(), demoWalletLimiter(demo.id, clientIp(req.headers)), { tooMany: TRY_DEMO_TOO_MANY, solana: solanaTryOn() });
    }
    const ctx = await tenantFrom(req);
    if (!can(ctx.role, "read")) throw new AccessDenied(403, "Your role cannot read wallets.");
    return await tryWalletResponse(await jsonBody(req), tryWalletClientFromEnv(), firstCloseRunLimiter(ctx.userId, clientIp(req.headers)), { solana: solanaTryOn() });
  } catch (e) { return errorResponse(e); }
}
