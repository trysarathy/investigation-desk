import { jobsCsv } from "@/server/jobs-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b Runs > Job queue "Export CSV" (B253): the newest jobs, entity scope applied. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await jobsCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
