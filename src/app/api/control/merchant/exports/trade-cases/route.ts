import { tradeCasesCsv } from "@/server/trade-cases-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Trade cases "Export CSV" (B190): the screen's list of trade cases. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await tradeCasesCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
