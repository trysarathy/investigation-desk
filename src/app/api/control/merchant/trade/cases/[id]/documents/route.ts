import { uploadTradeDocument } from "@/server/trade";
import { tradeUpload } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * Upload a presented document (multipart: `file`, `docType`, and its key fields as `f_<field>` parts unless the file
 * is a structured trade-document JSON). A new upload of the same type is a new version; older versions are kept.
 */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeUpload(req, async (ctx, form, key) => {
  const fields = Object.fromEntries(Object.entries(form.fields).filter(([k]) => k.startsWith("f_")).map(([k, v]) => [k.slice(2), v]));
  const r = await uploadTradeDocument(ctx, (await params).id, { docType: form.fields.docType ?? "", fields, fileName: form.fileName, bytes: form.bytes }, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
