import { dailyReportCsv } from "@/server/daily-report-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b Daily report > "Per entity" "Export CSV" (B164). ?date=YYYY-MM-DD[&entity=<id>]. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const p = new URL(req.url).searchParams;
  const date = p.get("date");
  if (!date) return json(400, { error: { code: "INVALID_SCOPE", message: "Give the merchant day (date)." } });
  const r = await dailyReportCsv(ctx, date, p.get("entity") || null);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
