import { apiWalletById, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/**
 * v4 M5 (B182): GET /api/control/v1/wallets/{id} with an API key (scope wallets:read). The id is the wallet id
 * GET /v1/wallets returns. Read-only; there is no other method. The id is
 * read from the request's own path and decoded once, as for /v1/invoices/{id} (B181).
 */
export async function GET(req: Request) {
  const last = new URL(req.url).pathname.replace(/\/$/, "").split("/").pop() ?? "";
  let id = "";
  try { id = decodeURIComponent(last); } catch { id = ""; }
  return apiV1(req, "wallets:read", (ctx, query) => apiWalletById(ctx, id, query));
}
