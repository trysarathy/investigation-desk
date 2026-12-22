import { auditLogCsv } from "@/server/org-admin";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Settings > Audit log "Export CSV": the whole audit log with its hash chain, ids only (Admin only). */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await auditLogCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
