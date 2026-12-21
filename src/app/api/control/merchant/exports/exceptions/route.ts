import { exceptionsListCsv } from "@/server/exports";
import { read } from "@/server/control-http";
import { queueTab } from "@/lib/clearline/merchant/exception-queue";

export const dynamic = "force-dynamic";

/**
 * v4 M3b "Export CSV" on Exceptions: the same query as the page (?status=…&type=…&owner=…&sla=…&entity=…), so the file
 * holds the rows on screen (Finance, an Approver or an Admin). Audited with the row count and SHA-256.
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const sp = new URL(req.url).searchParams;
  const v = (k: string) => sp.get(k)?.slice(0, 200) || null;
  const r = await exceptionsListCsv(ctx, queueTab(sp.get("status")), { entity: v("entity"), type: v("type"), owner: v("owner"), sla: v("sla") });
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
