import { importMt700 } from "@/server/trade";
import { tradeUpload } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Import the credit's terms from a SWIFT MT700 text file (multipart: `file`). Refused with every problem listed when it cannot be read. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeUpload(req, async (ctx, form, key) => {
  const r = await importMt700(ctx, (await params).id, { fileName: form.fileName, bytes: form.bytes }, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
