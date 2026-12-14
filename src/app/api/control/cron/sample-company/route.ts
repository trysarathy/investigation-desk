import { cronAuthorised } from "@/server/chain-checks";
import { provisioningConfigured } from "@/server/db/provisioning";
import { json } from "@/server/http";
import { driveSampleCompanies } from "@/server/sample-company/platform";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * fix/sample-company-server-build: the sample company's build, driven by the server (vercel.json, every minute), not
 * by the operator's open tab. Authenticated exactly like the chain-check cron ("Authorization: Bearer $CRON_SECRET";
 * anything else is 401 and does nothing). One pass starts no new step after 25 s (units are idempotent and run under
 * the build's lease, so an overlapping pass or the console's nudge never applies a unit twice). Answers counts only.
 */
export async function GET(req: Request): Promise<Response> {
  if (!cronAuthorised(req.headers.get("authorization"), process.env.CRON_SECRET)) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not authorised." } });
  if (!provisioningConfigured()) {
    console.error(JSON.stringify({ event: "sample_company_cron_skipped", code: "PROVISIONING_NOT_CONFIGURED" }));
    return json(200, { skipped: "the provisioning login is not configured (DATABASE_PROVISIONING_URL or CLEARLINE_PROVISIONING_PASSWORD)" });
  }
  try {
    const r = await driveSampleCompanies({ budgetMs: 25_000 });
    const line = { event: "sample_company_cron", due: r.due, stepped: r.stepped, busy: r.busy, units: r.units, finished: r.finished, failed: r.failed.length, codes: r.failed.map((f) => f.code) };
    (r.failed.length ? console.error : console.log)(JSON.stringify(line));
    return json(200, { due: r.due, stepped: r.stepped, busy: r.busy, units: r.units, finished: r.finished, failed: r.failed.length });
  } catch (e) {
    console.error(JSON.stringify({ event: "sample_company_cron_failed", code: (e as { code?: string }).code ?? "ERROR" }));
    return json(500, { error: { code: "SAMPLE_COMPANY_CRON_FAILED", message: "The sample company pass failed; the next one retries." } });
  }
}
