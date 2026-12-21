import { invoicesListCsv } from "@/server/exports";
import { read } from "@/server/control-http";
import { invoiceTab } from "@/lib/clearline/merchant/invoices-view";

export const dynamic = "force-dynamic";

/** v4 M3b "Export CSV" on Invoices: the page's own query (?status=…&entity=…&currency=…), so the file holds the rows on screen. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const sp = new URL(req.url).searchParams;
  const v = (k: string) => sp.get(k)?.slice(0, 200) || null;
  const r = await invoicesListCsv(ctx, invoiceTab(sp.get("status")), { entity: v("entity"), currency: v("currency") });
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
