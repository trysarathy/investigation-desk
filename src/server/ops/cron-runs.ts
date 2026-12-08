import { sql } from "drizzle-orm";

type Queue = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * feat/ops-alerts: one ops_cron_runs row per cron pass (drizzle/0105), through the jobs login. The health page and the
 * daily digest read it ("last cron run"). Never throws: recording must not fail the pass itself.
 */
export async function recordCronRun(queue: Queue, name: "chain_checks" | "ops_digest", ok: boolean, processed: number, failed: number): Promise<void> {
  try { await queue.execute(sql`select ops_record_cron_run(${name}, ${ok}, ${processed}, ${failed})`); } catch { /* the pass's own log line records it */ }
}
