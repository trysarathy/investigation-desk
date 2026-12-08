import { chainJobsDatabase, cronAuthorised, runDueChainChecks } from "@/server/chain-checks";
import { json } from "@/server/http";
import { log } from "@/server/ops/log";
import { recordCronRun } from "@/server/ops/cron-runs";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * feat/chain-live: the chain-check worker's cron entry (vercel.json, every minute). Vercel sends
 * "Authorization: Bearer $CRON_SECRET"; anything else is 401 and does nothing. Without CRON_SECRET (at least 16
 * characters) the route is off (401). One pass ends inside 9 s. Answers counts only.
 */
export async function GET(req: Request): Promise<Response> {
  if (!cronAuthorised(req.headers.get("authorization"), process.env.CRON_SECRET)) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not authorised." } });
  const queue = chainJobsDatabase();
  if (!queue) return json(200, { skipped: "the jobs database login is not configured (CLEARLINE_JOBS_PASSWORD or DATABASE_JOBS_URL)" });
  try {
    const r = await runDueChainChecks(queue);
    await recordCronRun(queue, "chain_checks", true, r.processed, r.failed);
    console.log(JSON.stringify({ event: "chain_checks_cron", processed: r.processed, done: r.done, retried: r.retried, failed: r.failed, reconciled: r.reconciled.length, members: r.members }));
    return json(200, { processed: r.processed, done: r.done, retried: r.retried, failed: r.failed, reconciled: r.reconciled.length, members: r.members, stoppedForTime: r.stoppedForTime });
  } catch (e) {
    // feat/ops-alerts: through the logger, so the error tracker (CLEARLINE_ERROR_TRACKER=database) records it too
    log.error("chain_checks_cron_failed", e);
    await recordCronRun(queue, "chain_checks", false, 0, 1);
    return json(500, { error: { code: "CHAIN_CHECKS_FAILED", message: "The chain-check pass failed; the next one retries." } });
  }
}
