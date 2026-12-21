import { journalLinesCsv } from "@/server/exports";
import { read } from "@/server/control-http";
import { journalTab } from "@/lib/clearline/merchant/journal-view";

export const dynamic = "force-dynamic";

/** v4 M3b "Export CSV" on Journal: the page's own query (?status=…&entity=…&month=…), one row per debit or credit line. A file only: nothing is posted. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const sp = new URL(req.url).searchParams;
  const v = (k: string) => sp.get(k)?.slice(0, 200) || null;
  const r = await journalLinesCsv(ctx, journalTab(sp.get("status")), { entity: v("entity"), month: v("month") });
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
