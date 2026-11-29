import { PackFormat, evidencePack } from "@/server/merchant-ui";
import { signedEvidencePack } from "@/server/integrity/evidence";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * The evidence pack as an attachment: ?order=<orderId> (one payment) or ?entity=<entityId>&month=YYYY-MM, with
 * &format=pdf|csv|json, or &format=signed (ledger-grade: one ZIP with all three, integrity.json with inclusion proofs
 * against signed daily roots, and signature.json; see /verify). Chain proof, provider record, bank line, approvals and audit trail. Finance, an Approver or an
 * Admin only (rc8 founder decision 3; the service checks it). The export is audited.
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const q = new URL(req.url).searchParams;
  const signed = q.get("format") === "signed";
  const f = PackFormat.safeParse(signed ? "json" : q.get("format") ?? "json");
  if (!f.success) return json(400, { error: { code: "INVALID_FORMAT", message: "format must be pdf, csv or json." } });
  const order = q.get("order");
  const entity = q.get("entity");
  const month = q.get("month");
  if (!order && !(entity && month)) return json(400, { error: { code: "INVALID_SCOPE", message: "Give order, or entity and month." } });
  const scope = order ? { kind: "payment" as const, orderId: order } : { kind: "month" as const, entityId: entity!, month: month! };
  const r = signed ? await signedEvidencePack(ctx, scope) : await evidencePack(ctx, scope, f.data);
  return new Response(r.body as BodyInit, {
    status: 200,
    headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Evidence-SHA256": r.sha256 },
  });
});
