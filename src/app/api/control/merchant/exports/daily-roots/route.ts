import { dailyRootsCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Evidence > "Tamper-evident records" "Export CSV" (B261): the daily roots the page lists, for Finance, an Approver or an Admin. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await dailyRootsCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
