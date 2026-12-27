import { integrationsCsv } from "@/server/integrations-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b Integrations "Data sources" and "Accounting systems" "Export CSV" (B251). ?table=sources|ledgers. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const table = new URL(req.url).searchParams.get("table");
  if (table !== "sources" && table !== "ledgers") return json(400, { error: { code: "INVALID_TABLE", message: "Give the table: sources or ledgers." } });
  const r = await integrationsCsv(ctx, table);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
