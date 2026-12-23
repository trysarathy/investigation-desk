import { auditorPaymentsCsv } from "@/server/auditor";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Audit > "Payments in the period" "Export CSV" (B152): the Auditor's granted period only, audited. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await auditorPaymentsCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
