import { postingRulesCsv } from "@/server/posting-rules-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 Posting rules sign-off "Export CSV" (B157): the version on screen with every worked example. Finance, Approver, Admin. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await postingRulesCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
