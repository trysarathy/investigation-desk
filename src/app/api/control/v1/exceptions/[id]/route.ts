import { apiExceptionById, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/**
 * v4 M5 (B179): GET /api/control/v1/exceptions/{id} with an API key (scope exceptions:read). Read-only; there is no
 * other method. The id is read from the request's own path and decoded once (an id may hold ":"), so it never depends
 * on how the framework decodes route parameters.
 */
export async function GET(req: Request) {
  const last = new URL(req.url).pathname.replace(/\/$/, "").split("/").pop() ?? "";
  let id = "";
  try { id = decodeURIComponent(last); } catch { id = ""; }
  return apiV1(req, "exceptions:read", (ctx, query) => apiExceptionById(ctx, id, query));
}
