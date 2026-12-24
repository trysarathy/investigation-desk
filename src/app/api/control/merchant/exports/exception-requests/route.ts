import { exceptionRequestsCsv } from "@/server/exception-requests-csv";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 M3b exception page "Resolution requests" "Export CSV" (B161). ?exception=<exceptionId>. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const id = new URL(req.url).searchParams.get("exception");
  if (!id) return json(400, { error: { code: "INVALID_SCOPE", message: "Give the exception." } });
  const r = await exceptionRequestsCsv(ctx, id);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
