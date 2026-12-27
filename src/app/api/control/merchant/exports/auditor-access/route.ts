import { auditorAccessCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Evidence > Auditor access "Export CSV" (B255): every auditor grant, for an Admin with access to every entity only. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await auditorAccessCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
