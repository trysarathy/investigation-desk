import { paymentAllocationsCsv } from "@/server/payment-allocations-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b payment allocations page "Invoices covered (approved)" "Export CSV" (B162). ?payment=<paymentId>. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const id = new URL(req.url).searchParams.get("payment");
  if (!id) return json(400, { error: { code: "INVALID_SCOPE", message: "Give the payment." } });
  const r = await paymentAllocationsCsv(ctx, id);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
