import "server-only";
import { eq } from "drizzle-orm";
import { sampleFailureText, sampleProgressLabel } from "@/lib/clearline/sample/units";
import * as t from "../db/schema";
import { provisioningConfigured } from "../db/provisioning";
import { withTenant, type TenantContext } from "../tenant";

export interface SampleStatus { ready: boolean; unitsDone: number; unitsTotal: number; progress: string; retired: boolean; stopped: string | null }

/**
 * v1/email-access part B: what the merchant shell says about a sample company ("Sample · fictional data", and "still
 * being prepared (Day 12 of 30)" while the operator's build runs). Its members read their own row only (row-level
 * security, drizzle/0098). Null for any other organisation.
 */
export async function sampleStatus(ctx: Pick<TenantContext, "userId" | "orgId">): Promise<SampleStatus | null> {
  const [r] = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.select().from(t.sampleCompanies).where(eq(t.sampleCompanies.orgId, ctx.orgId)), { read: true });
  if (!r) return null;
  // fix/sample-company-server-build: why preparation stopped (the recorded failure, or no provisioning login here at all)
  const code = r.finishedAt || r.retiredAt ? null : r.lastErrorCode ?? (provisioningConfigured() ? null : "PROVISIONING_NOT_CONFIGURED");
  return { ready: r.finishedAt !== null, unitsDone: r.unitsDone, unitsTotal: r.unitsTotal, progress: sampleProgressLabel(r.unitsDone), retired: r.retiredAt !== null,
    stopped: code ? sampleFailureText(r.unitsDone, code) : null };
}
