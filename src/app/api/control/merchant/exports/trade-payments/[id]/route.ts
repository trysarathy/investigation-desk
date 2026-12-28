import { tradePaymentsCsv } from "@/server/trade-payments-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b trade case "Payments > Linked records" "Export CSV" (B265): the records linked to one trade case. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => read(req, async (ctx) => {
  const r = await tradePaymentsCsv(ctx, decodeURIComponent((await params).id));
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
