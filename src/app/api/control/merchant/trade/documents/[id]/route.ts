import { tradeDocumentFile } from "@/server/trade";
import { tradeRead } from "@/server/trade-http";

export const dynamic = "force-dynamic";

/** One stored document version, always as a download, after its bytes are checked against the recorded sha256-v1 hash. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeRead(req, async (ctx) => {
  const f = await tradeDocumentFile(ctx, (await params).id);
  return new Response(Buffer.from(f.bytes), { status: 200, headers: {
    "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._-]+/g, "_")}"`,
    "x-content-type-options": "nosniff", "cache-control": "no-store", "x-clearline-sha256": f.sha256, "x-clearline-hash-algorithm": "sha256-v1",
  } });
});
