import { after } from "next/server";
import { jobDetail } from "@/server/job-queue";
import { driveJob, jobsQueue } from "@/server/job-advance";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * A1: the page keeps a background run going while a member watches it (no worker process on the host). Only a job of
 * the member's organisation (jobDetail checks); the work runs after the answer, as the member the job is for.
 */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => mutate(req, async (ctx) => {
  const { id } = await params;
  const { job } = await jobDetail(ctx, id);
  const queue = jobsQueue();
  const open = job.status === "queued" || job.status === "running";
  if (open && queue) after(() => driveJob(queue, job.id).then(() => undefined, () => undefined));
  return json(202, { jobId: job.id, status: job.status, driven: open && !!queue });
});
