import { providerMerchantPaymentsCsv } from "@/server/provider-merchant-payments-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b provider console > a merchant's payments "Export CSV" (B158). Only under that merchant's full grant. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => read(req, async (ctx) => {
  const r = await providerMerchantPaymentsCsv(ctx, decodeURIComponent((await params).id));
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
