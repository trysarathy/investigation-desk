import "server-only";
import { sql } from "drizzle-orm";
import type { PackIntegrity } from "@/lib/clearline/integrity/verify";
import type { Db, Tx } from "../db/client";

/**
 * v1/email-access part B: a SAMPLE COMPANY (data mode 'sample_company') holds fictional data, so nothing of it is ever
 * signed with the Clearline key and it has no daily Merkle roots (drizzle/0098 refuses both in the database too):
 * its signed-pack downloads are produced UNSIGNED, without roots or inclusion proofs, and say so.
 */
export const SAMPLE_NOT_SIGNED = "Sample · fictional data — not signed" as const;
export const SAMPLE_NOT_SIGNED_REASON = `${SAMPLE_NOT_SIGNED}. This pack belongs to a fictional sample company: it is never signed with the Clearline key and has no daily roots or inclusion proofs.`;

/** Whether the organisation is a sample company (read from the database, never from a request). */
export async function isSampleOrg(conn: Db | Tx, orgId: string): Promise<boolean> {
  const r = await conn.execute(sql`select is_sample_company(${orgId}::uuid) as s`);
  return r.rows[0]?.s === true;
}

/** The integrity part of a sample company's pack: no roots, no records (nothing to prove against). */
export function sampleIntegrity(orgId: string, now = new Date()): PackIntegrity & { unchained: number } {
  return { type: "clearline.pack-integrity", v: 1, organisation: orgId, generatedAt: now.toISOString(), roots: [], records: [], unchained: 0 };
}
