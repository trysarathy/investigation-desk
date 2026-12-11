import { exportAuditLog } from "@/server/audit-export";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/**
 * GET /api/control/audit/export?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv|json (UTC days, both included). An Admin
 * only. Every event in the range, with the hash-chain checks written into the file; the export is itself audited.
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const q = new URL(req.url).searchParams;
  const r = await exportAuditLog(ctx, { from: q.get("from") ?? "", to: q.get("to") ?? "", format: (q.get("format") ?? "csv") as "csv" });
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
