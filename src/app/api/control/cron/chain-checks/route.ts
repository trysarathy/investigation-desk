import { chainJobsDatabase, cronAuthorised, runDueChainChecks } from "@/server/chain-checks";
import { json } from "@/server/http";
import { sendDueWebhooks } from "@/server/webhooks";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * feat/chain-live: the chain-check worker's cron entry (vercel.json, every minute). Vercel sends
 * "Authorization: Bearer $CRON_SECRET"; anything else is 401 and does nothing. Without CRON_SECRET (at least 16
 * characters) the route is off (401). One pass ends inside 9 s. Answers counts only.
 * v4 M5: then, on its own 9 seconds, the signed webhooks that are due (B87: the same minute, so no new cron setting). A
 * webhook pass that fails never changes the chain-check answer.
 */
export async function GET(req: Request): Promise<Response> {
  if (!cronAuthorised(req.headers.get("authorization"), process.env.CRON_SECRET)) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not authorised." } });
  const queue = chainJobsDatabase();
  if (!queue) return json(200, { skipped: "the jobs database login is not configured (CLEARLINE_JOBS_PASSWORD or DATABASE_JOBS_URL)" });
  const webhooks = () => sendDueWebhooks(queue).then((w) => { console.log(JSON.stringify({ event: "webhooks_cron", ...w })); return w; })
    .catch((e) => { console.error(JSON.stringify({ event: "webhooks_cron_failed", code: (e as { code?: string }).code ?? "ERROR" })); return null; });
  try {
    const r = await runDueChainChecks(queue);
    console.log(JSON.stringify({ event: "chain_checks_cron", processed: r.processed, done: r.done, retried: r.retried, failed: r.failed, reconciled: r.reconciled.length, members: r.members }));
    return json(200, { processed: r.processed, done: r.done, retried: r.retried, failed: r.failed, reconciled: r.reconciled.length, members: r.members, stoppedForTime: r.stoppedForTime, webhooks: await webhooks() });
  } catch (e) {
    console.error(JSON.stringify({ event: "chain_checks_cron_failed", code: (e as { code?: string }).code ?? "ERROR" }));
    await webhooks();
    return json(500, { error: { code: "CHAIN_CHECKS_FAILED", message: "The chain-check pass failed; the next one retries." } });
  }
}
