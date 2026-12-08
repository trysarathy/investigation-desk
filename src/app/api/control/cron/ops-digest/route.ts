import { chainJobsDatabase, cronAuthorised } from "@/server/chain-checks";
import { emailSender } from "@/server/email";
import { json } from "@/server/http";
import { digestRecipients, runOpsDigest } from "@/server/ops/digest";
import { log } from "@/server/ops/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * feat/ops-alerts: the founder's daily digest (vercel.json cron, once a day; src/server/ops/digest.ts). Vercel sends
 * "Authorization: Bearer $CRON_SECRET"; anything else is 401 and does nothing. Needs the jobs login and
 * CLEARLINE_ALERT_EMAIL_TO; without either it answers what is missing and sends nothing. Answers counts only.
 */
export async function GET(req: Request): Promise<Response> {
  if (!cronAuthorised(req.headers.get("authorization"), process.env.CRON_SECRET)) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not authorised." } });
  const queue = chainJobsDatabase();
  if (!queue) return json(200, { skipped: "the jobs database login is not configured (CLEARLINE_JOBS_PASSWORD or DATABASE_JOBS_URL)" });
  let to: string[];
  try { to = digestRecipients(); } catch { return json(200, { skipped: "CLEARLINE_ALERT_EMAIL_TO is not a list of e-mail addresses" }); }
  if (!to.length) return json(200, { skipped: "CLEARLINE_ALERT_EMAIL_TO is not set" });
  try {
    const r = await runOpsDigest({ queue, sender: emailSender(), to, origin: process.env.CLEARLINE_ORIGIN || undefined });
    log.info("ops_digest_sent", { sent: r.sent, problems: r.problems.length });
    return json(200, { sent: r.sent, problems: r.problems.length });
  } catch (e) {
    log.error("ops_digest_failed", e);
    return json(500, { error: { code: "OPS_DIGEST_FAILED", message: "The digest was not sent; tomorrow's run tries again." } });
  }
}
