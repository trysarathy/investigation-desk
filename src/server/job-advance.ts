import "server-only";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { Db } from "./db/client";
import * as schema from "./db/schema";
import { neonLoginUrl } from "./db/neon-logins";
import { claimJob, runOne, runWorkerOnce } from "./jobs";
import { workerHandlers } from "./job-handlers";

/**
 * A1: background jobs on a host with no worker process (Vercel). The queue is the same (jobs.ts) and uses the same
 * limited jobs login (DATABASE_JOBS_URL); the work is driven from three places, each within one function's time limit:
 * - right after "Run reconciliation" answers (the route's `after()`), on that job;
 * - while a member has the page open (POST …/jobs/[id]/advance), on that job;
 * - once a day from the host's scheduler (GET /api/control/cron/jobs), on every due job.
 * A worker process (scripts/jobs/worker.ts) still works the same queue unchanged. Two drivers never hold one job: a
 * claim is `FOR UPDATE SKIP LOCKED` with a lease.
 */

declare global { var __clearlineJobsDb: Db | undefined }

/**
 * The jobs login's connection (CLEARLINE_JOBS_PASSWORD on a Neon-hosted database, else DATABASE_JOBS_URL), or null
 * when neither is set: the job then waits for another driver.
 */
export function jobsQueue(env: NodeJS.ProcessEnv = process.env): Db | null {
  const url = neonLoginUrl("jobs", env) ?? env.DATABASE_JOBS_URL;
  if (!url) return null;
  globalThis.__clearlineJobsDb ??= drizzle(new Pool({ connectionString: url, max: 2, statement_timeout: 15_000 }), { schema }) as Db;
  return globalThis.__clearlineJobsDb;
}

/** Start no new slice after this long, so the slice in hand (≤ 20 s of chain reads, then the run) ends inside 60 s. */
export const DRIVE_MS = 25_000;

/** Work one job, slice after slice, until it is done (or failed, or another driver holds it) or the time is up. */
export async function driveJob(queue: Db, jobId: string, o: { handlers?: ReturnType<typeof workerHandlers>; deadlineMs?: number; now?: () => Date } = {}) {
  const now = o.now ?? (() => new Date());
  const handlers = o.handlers ?? workerHandlers(queue);
  const stopAt = Date.now() + (o.deadlineMs ?? DRIVE_MS);
  const workerId = `drive-${randomUUID()}`;
  let last: Awaited<ReturnType<typeof runOne>> | "not_claimed" = "not_claimed";
  while (Date.now() < stopAt) {
    const job = await claimJob(queue, workerId, now(), jobId);
    if (!job) break;
    last = await runOne({ queue }, job, handlers[job.kind], now, () => undefined);
    if (last !== "yielded") break;
  }
  return last;
}

/** The daily backstop: every due job, until the time is up. */
export async function driveDue(queue: Db, o: { deadlineMs?: number } = {}) {
  const stopAt = Date.now() + (o.deadlineMs ?? DRIVE_MS);
  return runWorkerOnce({ queue, handlers: workerHandlers(queue), maxJobs: 50, shouldStop: () => Date.now() >= stopAt });
}
