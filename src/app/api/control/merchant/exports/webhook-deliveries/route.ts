import { read } from "@/server/control-http";
import { webhookTriesCsv } from "@/server/webhooks";

export const dynamic = "force-dynamic";

/** v4 M5 Developers > Recent deliveries "Export CSV" (B143): every try of the webhook retry log (Admin only). */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await webhookTriesCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
