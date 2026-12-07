import { createHash, timingSafeEqual } from "node:crypto";
import { driveDue, jobsQueue } from "@/server/job-advance";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * A1: the host's daily scheduler (vercel.json) works every due job: scheduled runs and any background run no page
 * finished. Only with `Authorization: Bearer <CRON_SECRET>`; without CRON_SECRET set it refuses everyone.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16 || !timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) return json(401, { error: "unauthorized" });
  const queue = jobsQueue();
  if (!queue) return json(503, { error: "jobs_login_not_configured" });
  const s = await driveDue(queue);
  return json(200, { done: s.done, yielded: s.yielded, retried: s.retried, dead: s.dead, cancelled: s.cancelled });
}
