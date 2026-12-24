import { depthsCsv } from "@/server/depths-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b "Confirmation depth" "Export CSV" (B166), on Wallets and Settings > Confirmation depths. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await depthsCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
