import { cronAuthorised } from "@/server/chain-checks";
import { json } from "@/server/http";
import { openOwnerDb } from "@/server/merchant-setup";
import { errorTracker } from "@/server/ops/errors";
import { runRetention } from "@/server/privacy/retention";
import { retentionDatabaseUrl } from "@/server/privacy/retention-url";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Pro (docs/ops/PILOT_OPERATIONS.md); a daily pass over every organisation

/**
 * feat/retention-cron: the retention pass in production (vercel.json, daily 19:10 UTC = 03:10 Singapore, as staging).
 * Authorised exactly as the chain-check cron (Authorization: Bearer $CRON_SECRET, else 401, nothing runs). It runs
 * runRetention — the same pass as `npm run jobs:retention` — on DATABASE_RETENTION_URL, the schema owner login
 * (openOwnerDb refuses any other login); on a hosted Neon deployment without it, on the owner login the hosted build
 * already uses (retentionDatabaseUrl). Without it the route refuses with 503 and reports it (log line and error
 * tracker): deletion is never silently skipped. Every pass is recorded in retention_runs, which Admins see on Settings.
 * Answers counts only.
 */
async function report(code: string, err: unknown) {
  console.error(JSON.stringify({ event: "retention_cron_failed", code }));
  try { await errorTracker().captureException(err, { event: "retention_cron_failed", tags: { code } }); } catch { /* the log line above stands */ }
}

export async function GET(req: Request): Promise<Response> {
  if (!cronAuthorised(req.headers.get("authorization"), process.env.CRON_SECRET)) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not authorised." } });
  const url = retentionDatabaseUrl();
  if (!url) {
    const message = "Retention did not run: DATABASE_RETENTION_URL (the schema owner login) is not configured, and no hosted owner login was found. Uploaded files are not being deleted.";
    await report("RETENTION_NOT_CONFIGURED", new Error(message));
    return json(503, { error: { code: "RETENTION_NOT_CONFIGURED", message } });
  }
  let close: (() => Promise<void>) | undefined;
  try {
    const owner = await openOwnerDb(url);
    close = owner.close;
    const r = await runRetention(owner.db, { now: new Date() });
    console.log(JSON.stringify({ event: "retention_cron", runId: r.runId, counts: r.counts }));
    return json(200, { runId: r.runId, counts: r.counts });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    await report(typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code) ? code : "RETENTION_FAILED", e);
    return json(500, { error: { code: "RETENTION_FAILED", message: "The retention pass failed; it is recorded and the next daily pass retries." } });
  } finally {
    await close?.();
  }
}
