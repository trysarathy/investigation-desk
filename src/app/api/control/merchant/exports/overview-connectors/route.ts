import { overviewConnectorsCsv } from "@/server/overview-connectors-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b Overview > "Connectors" "Export CSV" (B165). ?entity=<id>&month=YYYY-MM. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const p = new URL(req.url).searchParams;
  const entity = p.get("entity"), month = p.get("month");
  if (!entity || !month) return json(400, { error: { code: "INVALID_SCOPE", message: "Give the entity and the month." } });
  const r = await overviewConnectorsCsv(ctx, entity, month);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
