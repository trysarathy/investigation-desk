import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { auditExportCsv, auditExportJson, checkRange, type AuditExportRow, type ChainResult } from "@/lib/clearline/integrity/audit-export";
import { can } from "./authz";
import { serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { AccessDenied, withTenant, type TenantContext } from "./tenant";

/**
 * Platform plan E2: export the organisation's audit log for a date range (UTC days, both included), as CSV or JSON,
 * with EVERY event in the range (never cut at a page size: a range over MAX_ROWS is refused and must be narrowed)
 * and the hash-chain checks in the file. An Admin only, like the audit-log page. The export is itself audited (ids,
 * dates, counts and the file's SHA-256; never the content).
 */
export const MAX_ROWS = 100_000;
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "not a calendar date");
export const AuditExportInput = z.object({ from: Day, to: Day, format: z.enum(["csv", "json"]) }).strict()
  .refine((v) => v.from <= v.to, { message: "from must be on or before to", path: ["to"] });
const TS = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

export async function exportAuditLog(ctx: TenantContext, input: z.input<typeof AuditExportInput>, now = new Date()) {
  if (!can(ctx.role, "manage_members")) throw new AccessDenied(403, "Only an Admin exports the audit log.");
  const v = AuditExportInput.parse(input);
  const start = `${v.from}T00:00:00Z`, end = new Date(Date.parse(`${v.to}T00:00:00Z`) + 86_400_000).toISOString();
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const count = Number(((await tx.execute(sql`select count(*)::bigint as n from audit_events where org_id = ${ctx.orgId}::uuid and at >= ${start}::timestamptz and at < ${end}::timestamptz`)).rows[0] as { n: string }).n);
    if (count > MAX_ROWS) throw new RequestRefused(422, "AUDIT_RANGE_TOO_LARGE", `${count} events in this range; export at most ${MAX_ROWS} at a time (choose fewer days). Nothing is left out silently.`);
    const raw = (await tx.execute(sql`
      select e.seq::text as seq, e.engine_id, to_char(e.at at time zone 'UTC', ${sql.raw(TS)}) as at_text, e.actor_user_id, e.source, e.action, e.entity_type, e.entity_id, e.summary,
        e.details::text as details_text, e.org_id::text as org_id, to_char(e.chained_at at time zone 'UTC', ${sql.raw(TS)}) as chained_text,
        coalesce(e.chain_index, l.chain_index)::text as chain_index, coalesce(e.prev_hash, l.prev_hash) as prev_hash, coalesce(e.hash, l.hash) as hash, coalesce(e.hash_alg, l.hash_alg) as hash_alg
      from audit_events e left join audit_chain_legacy l on l.org_id = e.org_id and l.seq = e.seq
      where e.org_id = ${ctx.orgId}::uuid and e.at >= ${start}::timestamptz and e.at < ${end}::timestamptz order by e.seq`)).rows as Record<string, string | null>[];
    const rows: AuditExportRow[] = raw.map((r) => ({
      seq: r.seq!, at: r.at_text!, actorUserId: r.actor_user_id, source: r.source!, action: r.action!, entityType: r.entity_type, entityId: r.entity_id, summary: r.summary!, detailsText: r.details_text,
      chain: r.hash && r.chain_index ? { index: r.chain_index, prevHash: r.prev_hash!, hash: r.hash, hashAlg: r.hash_alg!, event: {
        orgId: r.org_id!, chainIndex: r.chain_index, seq: r.seq!, engineId: r.engine_id, source: r.source!, actorUserId: r.actor_user_id, action: r.action!, entityType: r.entity_type,
        entityId: r.entity_id, summary: r.summary!, at: r.at_text!, chainedAt: r.chained_text, detailsText: r.details_text } } : null,
    }));
    const d = (await tx.execute(sql`select * from audit_chain_verify(${ctx.orgId}::uuid)`)).rows[0] as Record<string, string | null>;
    const chain: ChainResult = { ok: d.first_break === null, entries: Number(d.entries ?? 0), erased: Number(d.erased ?? 0), firstBreak: d.first_break === null ? null : Number(d.first_break), reason: d.reason, headHash: d.head_hash };
    const range = checkRange(rows);
    const meta = { organisation: ctx.orgSlug, from: v.from, to: v.to, generatedAt: now.toISOString(), generatedBy: ctx.userId };
    const body = v.format === "csv" ? auditExportCsv(meta, chain, range, rows) : auditExportJson(meta, chain, range, rows);
    const sha256 = createHash("sha256").update(body).digest("hex");
    await serverAudit(tx, ctx, "audit_log_exported", null, null, `Exported the audit log ${v.from} to ${v.to} (${v.format}, ${rows.length} events).`,
      { from: v.from, to: v.to, format: v.format, events: rows.length, sha256, chainOk: chain.ok, rangeOk: range.ok });
    return { body, sha256, rows: rows.length, chainOk: chain.ok, rangeOk: range.ok, contentType: v.format === "csv" ? "text/csv; charset=utf-8" : "application/json",
      fileName: `clearline-audit-${ctx.orgSlug}-${v.from}-to-${v.to}.${v.format}` };
  });
}
