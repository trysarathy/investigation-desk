import { walletsListCsv } from "@/server/exports";
import { read } from "@/server/control-http";
import { walletTab } from "@/lib/clearline/merchant/wallets-view";

export const dynamic = "force-dynamic";

/** v4 M3b "Export CSV" on Wallets: the page's own tab (?tab=listed|deposit|counterparty|removed), so the file holds the rows on screen. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await walletsListCsv(ctx, walletTab(new URL(req.url).searchParams.get("tab")));
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
