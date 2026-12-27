import { paymentDifferencesCsv } from "@/server/payment-differences-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b payment page "Differences" "Export CSV" (B259). ?order=<orderId>. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const order = new URL(req.url).searchParams.get("order");
  if (!order) return json(400, { error: { code: "INVALID_SCOPE", message: "Give the payment (order)." } });
  const r = await paymentDifferencesCsv(ctx, order);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
