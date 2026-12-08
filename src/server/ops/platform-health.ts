import "server-only";
import { sql } from "drizzle-orm";
import { database } from "../db/client";
import { withProvisioning } from "../db/provisioning";
import { requirePlatformOperator } from "../onboarding/platform";
import type { Principal } from "../tenant";
import type { OpsCounts } from "./digest";

export interface FailedChainJob { org: string; entity: string; error: string | null; attempts: number; finished_at: string }
export interface FailedXeroDraft { org: string; entity: string; error: string | null; attempts: number; at: string }
export type PlatformHealth =
  | { database: "ok"; checkedAt: string; counts: OpsCounts; failedChainJobs: FailedChainJob[]; failedXeroDrafts: FailedXeroDraft[] }
  | { database: "unreachable"; checkedAt: string };

/**
 * feat/ops-alerts: what /control/platform/health shows, for a platform operator only (anyone else: not found). Reads
 * prov_ops_health (drizzle/0105) through the provisioning login, and pings the runtime login: "database reachable"
 * means both answered. Counts over the last 24 hours; the ten latest failed chain checks and Xero postings.
 */
export async function platformHealth(p: Principal, now = new Date()): Promise<PlatformHealth> {
  await requirePlatformOperator(p);
  const checkedAt = now.toISOString();
  try {
    await database().execute(sql`select 1`);
    const row = (await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_ops_health", [])))[0]?.prov_ops_health as
      (OpsCounts & { failed_chain_jobs: FailedChainJob[]; failed_xero_drafts: FailedXeroDraft[] }) | undefined;
    if (!row) return { database: "unreachable", checkedAt };
    const { failed_chain_jobs, failed_xero_drafts, ...counts } = row;
    return { database: "ok", checkedAt, counts, failedChainJobs: failed_chain_jobs, failedXeroDrafts: failed_xero_drafts };
  } catch {
    return { database: "unreachable", checkedAt };
  }
}
