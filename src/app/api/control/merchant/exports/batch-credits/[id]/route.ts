import { batchCreditsCsv } from "@/server/batch-credits-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Batch page "Bank credits considered" "Export CSV" (B262): the bank credits the engine considered for one batch, entity scope applied. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => read(req, async (ctx) => {
  const r = await batchCreditsCsv(ctx, decodeURIComponent((await params).id));
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
