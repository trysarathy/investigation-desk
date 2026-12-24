import { apiInvoiceById, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/**
 * v4 M5 (B181): GET /api/control/v1/invoices/{id} with an API key (scope invoices:read). The id is the invoice id, the one
 * GET /v1/invoices lists and a payment.matched webhook carries in data.id. Read-only; there is no other method. The id is
 * read from the request's own path and decoded once, as for /v1/matches/{id} (B180).
 */
export async function GET(req: Request) {
  const last = new URL(req.url).pathname.replace(/\/$/, "").split("/").pop() ?? "";
  let id = "";
  try { id = decodeURIComponent(last); } catch { id = ""; }
  return apiV1(req, "invoices:read", (ctx, query) => apiInvoiceById(ctx, id, query));
}
