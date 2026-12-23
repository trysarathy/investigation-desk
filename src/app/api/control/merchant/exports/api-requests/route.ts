import { apiLogCsv } from "@/server/api-keys";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M5 Developers > Logs "Export CSV" (B141): every /v1 request the log keeps, path only, masked key (Admin only). */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await apiLogCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
