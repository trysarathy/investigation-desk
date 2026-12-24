import { closeTypesCsv } from "@/server/close-types-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b Close "Export CSV" of the open-exceptions-by-type table (B159). ?entity=<entityId>&month=YYYY-MM. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const q = new URL(req.url).searchParams;
  const entity = q.get("entity"), month = q.get("month");
  if (!entity || !month) return json(400, { error: { code: "INVALID_SCOPE", message: "Give entity and month (YYYY-MM)." } });
  const r = await closeTypesCsv(ctx, entity, month);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
