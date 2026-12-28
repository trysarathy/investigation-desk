import { approvalsCsv } from "@/server/exports";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/**
 * v4 M3b Approvals "Export CSV" (B146): every decided and superseded request the screen lists, entity scope applied.
 * B263: `?view=waiting` gives the "Awaiting a decision" list instead; any other value is refused, never guessed.
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const v = new URL(req.url).searchParams.get("view");
  if (v !== null && v !== "waiting") return Response.json({ error: "Unknown view. Use view=waiting or leave it out." }, { status: 400 });
  const r = await approvalsCsv(ctx, v === "waiting" ? "waiting" : "decided");
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
