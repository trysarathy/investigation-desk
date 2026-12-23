import { ledgerPostingsCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M6 Ledger > Posting log "Export CSV" (B145): every posting the log keeps, entity scope applied. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await ledgerPostingsCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
