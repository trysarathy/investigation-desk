import { workbenchCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** B249: Reconciliation workbench "Export CSV" (?entity= as the page's entity chip). */
export const GET = (req: Request) => read(req, async (ctx) => {
  const entity = new URL(req.url).searchParams.get("entity");
  const r = await workbenchCsv(ctx, entity && entity.length <= 64 ? entity : null);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
