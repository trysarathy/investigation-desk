import { syncLogCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Integrations "Export CSV" (B142): the sync log as the screen lists it, entity scope applied. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await syncLogCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
