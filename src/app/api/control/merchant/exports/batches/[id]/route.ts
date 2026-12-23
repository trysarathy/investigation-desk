import { batchBridgeCsv } from "@/server/batch-bridge-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Batch bridge "Export CSV" (B149): one batch's bridge steps, entity scope applied. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => read(req, async (ctx) => {
  const r = await batchBridgeCsv(ctx, decodeURIComponent((await params).id));
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
