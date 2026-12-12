import { normaliseUpload, type BringInProgress } from "@/server/normalise";
import { mutate } from "@/server/control-http";
import { json, progressStream, wantsNdjson } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * Write a confirmed upload's accepted rows into the reconciliation tables (idempotent). Body: {}. With
 * `Accept: application/x-ndjson` (the upload page) the answer is streamed: progress lines while the rows are written in
 * chunks, then one final line with the same status and body as the plain answer (B-14).
 */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => mutate(req, async (ctx, _body, key) => {
  const id = (await params).id;
  const run = async (onProgress?: (p: BringInProgress) => void) => {
    const r = await normaliseUpload(ctx, id, key, undefined, { onProgress });
    return json(r.status, { ...r.body, replayed: r.replayed });
  };
  return wantsNdjson(req) ? progressStream<BringInProgress>(run) : run();
});
