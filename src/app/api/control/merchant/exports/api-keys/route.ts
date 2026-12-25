import { read } from "@/server/control-http";
import { apiKeysCsv } from "@/server/developer-exports";

export const dynamic = "force-dynamic";

/** v4 M5 Developers > API keys "Export CSV" (B192): the table's rows, Admin with every entity only, audited. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await apiKeysCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
