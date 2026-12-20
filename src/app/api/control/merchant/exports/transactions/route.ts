import { PaymentFilters } from "@/server/merchant";
import { transactionsListCsv } from "@/server/exports";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** The page's query names → the PaymentFilters fields (the same URL the Transactions page uses). */
const PARAM: Record<string, string> = { entity: "entityId", result: "result", difference: "differenceType", network: "network", token: "token", batch: "batchId", minAge: "minAgeDays", maxAge: "maxAgeDays", search: "search", pending: "pending", wallet: "wallet", dateFrom: "dateFrom", dateTo: "dateTo" };
const INT = new Set(["minAgeDays", "maxAgeDays"]);

/**
 * v4 M3b "Export CSV": the Transactions list for the page's own filters (?result=…&network=…&pending=1&orders=a,b), every
 * matching payment, as CSV (Finance, an Approver or an Admin). Audited with the row count and SHA-256.
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const sp = new URL(req.url).searchParams;
  const q: Record<string, unknown> = {};
  for (const [k, field] of Object.entries(PARAM)) {
    const v = sp.get(k);
    if (v === null || v === "") continue;
    q[field] = field === "pending" ? v === "1" : INT.has(field) ? (/^\d{1,4}$/.test(v) ? Number(v) : NaN) : v;
  }
  if (q.pending === false) delete q.pending;
  const f = PaymentFilters.safeParse(q);
  if (!f.success) return json(400, { error: { code: "INVALID_FILTERS", message: "Some filters were not valid." } });
  const orders = (sp.get("orders") ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const r = await transactionsListCsv(ctx, f.data, orders);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
