import { correctionsCsv } from "@/server/corrections-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b Close "Export CSV" of the corrections of locked months (B257). ?entity=<entityId>. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const entity = new URL(req.url).searchParams.get("entity");
  if (!entity) return json(400, { error: { code: "INVALID_SCOPE", message: "Give entity." } });
  const r = await correctionsCsv(ctx, entity);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
