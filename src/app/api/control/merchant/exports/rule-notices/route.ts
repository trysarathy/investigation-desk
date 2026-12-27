import { ruleNoticesCsv } from "@/server/rule-notices-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Runs "Rule change would differ" "Export CSV" (B258): the screen's notices, entity scope applied. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await ruleNoticesCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
