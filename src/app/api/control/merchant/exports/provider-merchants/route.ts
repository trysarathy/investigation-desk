import { providerMerchantsCsv } from "@/server/provider-merchants-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b provider console > Merchants "Export CSV" (B155). Provider Admin and Provider Ops; aggregates only. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await providerMerchantsCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
