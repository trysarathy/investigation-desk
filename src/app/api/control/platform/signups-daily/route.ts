import { principalFrom } from "@/server/control-http";
import { errorResponse } from "@/server/http";
import { signupsDailyCsv } from "@/server/self-serve/daily-csv";

export const dynamic = "force-dynamic";

/** v4 M3b platform console > Sign-ups > "Last 30 days" "Export CSV" (B169). Platform operators only; anyone else: 404. */
export async function GET(req: Request): Promise<Response> {
  try {
    const r = await signupsDailyCsv(await principalFrom(req));
    return new Response(r.body, { status: 200, headers: { "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-SHA256": r.sha256 } });
  } catch (e) { return errorResponse(e); }
}
