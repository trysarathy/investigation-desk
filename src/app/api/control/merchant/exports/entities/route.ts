import { entitiesCsv } from "@/server/entities-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Settings > Entities "Export CSV" (B250). */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await entitiesCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
