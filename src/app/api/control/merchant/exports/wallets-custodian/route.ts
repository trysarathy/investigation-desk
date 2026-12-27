import { offchainListCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** B240: Wallets > Custodian "Export CSV", the custodian and exchange movements on screen. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await offchainListCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
