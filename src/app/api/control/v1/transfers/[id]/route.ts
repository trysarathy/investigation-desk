import { apiTransferById, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/**
 * v4 M5 (B184): GET /api/control/v1/transfers/{id} with an API key (scope transfers:read). The id is the one
 * GET /v1/transfers returns (network:tx_hash:log_index). Read-only; there is no other method. The id is read from the
 * request's own path and decoded once, as for /v1/wallets/{id} (B182).
 */
export async function GET(req: Request) {
  const last = new URL(req.url).pathname.replace(/\/$/, "").split("/").pop() ?? "";
  let id = "";
  try { id = decodeURIComponent(last); } catch { id = ""; }
  return apiV1(req, "transfers:read", (ctx, query) => apiTransferById(ctx, id, query));
}
