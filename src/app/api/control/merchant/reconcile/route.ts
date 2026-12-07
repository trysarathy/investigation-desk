import { after } from "next/server";
import { z } from "zod";
import { startReconciliation } from "@/server/merchant";
import { driveJob, jobsQueue } from "@/server/job-advance";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";
// Vercel Hobby's function limit. With the live chain on, the run is a background job (A1): this answers 202 at once and
// works the job's first slices after the answer, within this limit; the page and the daily cron continue it.
export const maxDuration = 60;

const Body = z.object({ entityId: z.string().min(1).max(64) }).strict();

/** Reconcile one entity's ingested rows (Payment Operations or Finance). An identical rerun changes nothing. */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await startReconciliation(ctx, Body.parse(body).entityId, key);
  if (r.background) {
    const queue = jobsQueue();
    const jobId = String(r.body.jobId);
    if (queue && !r.replayed) after(() => driveJob(queue, jobId).then(() => undefined, (e: unknown) => console.error(JSON.stringify({ event: "job_drive_failed", jobId, code: (e as { code?: string }).code ?? "error" }))));
  }
  return json(r.status, { ...r.body, replayed: r.replayed, background: r.background });
});
