import { reportStatusOf, uploadReportCsv } from "@/server/upload-report-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b upload validation report "Export CSV" (B153): row numbers, statuses and reasons, never cell values. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => read(req, async (ctx) => {
  const r = await uploadReportCsv(ctx, decodeURIComponent((await params).id), reportStatusOf(new URL(req.url).searchParams.get("status")));
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
