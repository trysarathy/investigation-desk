import { providerPilotCsv } from "@/server/provider-pilot-csv";
import { read } from "@/server/control-http";

export const dynamic = "force-dynamic";

/** v4 M3b provider console > Pilot metrics > Per merchant "Export CSV" (B156). Provider Admin and Provider Ops; aggregates only. */
export const GET = (req: Request) => read(req, async (ctx) => {
  const r = await providerPilotCsv(ctx);
  return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
});
