import { reportCsv } from "@/server/exports";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b "Export CSV" on Reports: ?report=reconciliation&entity=…&month=YYYY-MM, or ?report=aging[&entity=…] (one row per open invoice). */
export const GET = (req: Request) => read(req, async (ctx) => {
  const sp = new URL(req.url).searchParams;
  const report = sp.get("report"), entity = sp.get("entity")?.slice(0, 200) || null, month = sp.get("month");
  if (report !== "aging" && report !== "reconciliation") return json(400, { error: { code: "INVALID_REPORT", message: "report must be reconciliation or aging." } });
  if (report === "reconciliation" && (!entity || !month || !/^\d{4}-\d{2}$/.test(month))) return json(400, { error: { code: "INVALID_SCOPE", message: "Give entity and month (YYYY-MM)." } });
  const r = await reportCsv(ctx, report === "aging" ? { report, entity } : { report, entity: entity!, month: month! });
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
