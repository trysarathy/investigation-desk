import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { parseOffchainCsv, type OffchainKind } from "@/lib/clearline/offchain/sources";
import { chainHashKey, offchainLines, type ChainFactSeen, type OffchainLine } from "@/lib/clearline/merchant/offchain-view";
import { can } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { RequestRefused } from "./errors";
import { AccessDenied, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M1 (B239, drizzle/0147): store a custodian's or exchange's transaction-history CSV, read by `parseOffchainCsv`
 * (B238). Finance or Payment Operations (the people who upload files) import for an entity in their scope. As with the
 * wallets file (B217), the whole file is refused when any line is wrong, so what is stored is always exactly the file.
 * A movement already stored (same kind, source and the source's own id) is kept as it was and counted, never changed.
 * Nothing here calls the source: no connection is built, and no key that can sign is ever asked for.
 */
export const OFFCHAIN_CSV_MAX_CHARS = 2_000_000;
export const OffchainImport = z.object({
  entityId: z.string().min(1).max(64),
  kind: z.enum(["custodian", "exchange"]),
  source: z.string().trim().min(1, "Name the custodian or exchange account.").max(120),
  csv: z.string().min(1).max(OFFCHAIN_CSV_MAX_CHARS),
}).strict();

/**
 * Token decimals by symbol from the issuer-contract list. A symbol with different decimals on different networks is
 * left out, so its rows are refused by line rather than read with a guessed scale (a custodian file names no contract).
 */
export async function decimalsBySymbol(tx: Tx): Promise<Map<string, number>> {
  const seen = new Map<string, Set<number>>();
  for (const k of await tx.select({ symbol: t.tokenConfig.symbol, decimals: t.tokenConfig.decimals }).from(t.tokenConfig)) {
    const s = k.symbol.toUpperCase();
    seen.set(s, (seen.get(s) ?? new Set()).add(k.decimals));
  }
  return new Map([...seen].filter(([, d]) => d.size === 1).map(([s, d]) => [s, [...d][0]]));
}

export async function importOffchainCsv(ctx: TenantContext, input: z.input<typeof OffchainImport>, idempotencyKey: string) {
  if (!can(ctx.role, "merchant_upload")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const v = OffchainImport.parse(input);
  requireEntity(ctx, v.entityId);
  const key = IdempotencyKey.parse(idempotencyKey);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "offchain_import", ...v }, async () => {
    const [entity] = await tx.select({ id: t.merchantEntities.id }).from(t.merchantEntities)
      .where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, v.entityId)));
    if (!entity) throw new AccessDenied(404, "Not found.");
    const parsed = parseOffchainCsv(v.csv, { kind: v.kind as OffchainKind, source: v.source, decimals: await decimalsBySymbol(tx) });
    if (parsed.errors.length) throw new RequestRefused(422, "OFFCHAIN_CSV", `Nothing was stored. ${parsed.errors.join(" ")}`);
    if (!parsed.transfers.length) throw new RequestRefused(422, "OFFCHAIN_CSV", "Nothing was stored. The file has no movements.");
    const rows = parsed.transfers.map((m) => ({
      orgId: ctx.orgId, entityId: v.entityId, kind: m.kind, source: m.source, externalId: m.externalId, account: m.account,
      direction: m.direction, symbol: m.symbol, decimals: m.decimals, amountBaseUnits: m.amountBaseUnits, network: m.network,
      txHash: m.txHash, counterparty: m.counterparty, occurredAt: new Date(m.occurredAt), raw: m.raw, importedBy: ctx.userId,
    }));
    let stored = 0;
    for (let i = 0; i < rows.length; i += 500) {
      stored += (await tx.insert(t.offchainTransfers).values(rows.slice(i, i + 500)).onConflictDoNothing().returning({ id: t.offchainTransfers.externalId })).length;
    }
    const already = rows.length - stored;
    await serverAudit(tx, ctx, "offchain_import", "entity", v.entityId,
      `${v.kind === "custodian" ? "Custodian" : "Exchange"} file from ${v.source}: ${stored} movement${stored === 1 ? "" : "s"} stored${already ? `, ${already} already stored` : ""}`,
      { kind: v.kind, source: v.source, stored, alreadyStored: already });
    return { status: 200, body: { entityId: v.entityId, kind: v.kind, source: v.source, stored, alreadyStored: already } };
  }));
}

export interface OffchainRow { entityId: string; kind: string; source: string; externalId: string; account: string; direction: string; symbol: string; decimals: number; amountBaseUnits: string; network: string | null; txHash: string | null; counterparty: string | null; occurredAt: string }

/** The stored movements of one entity, newest first (at most `limit`). Any member who may read, within their scope. */
export async function offchainTransfersOf(ctx: TenantContext, entityId: string, limit = 200): Promise<OffchainRow[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  requireEntity(ctx, entityId);
  const O = t.offchainTransfers;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => (await tx.select().from(O)
    .where(and(eq(O.orgId, ctx.orgId), eq(O.entityId, entityId))).orderBy(desc(O.occurredAt), O.externalId).limit(Math.min(Math.max(limit, 1), 1000)))
    .map(toRow), { read: true });
}

const toRow = (r: typeof t.offchainTransfers.$inferSelect): OffchainRow => ({ entityId: r.entityId, kind: r.kind, source: r.source, externalId: r.externalId, account: r.account, direction: r.direction, symbol: r.symbol, decimals: r.decimals,
      amountBaseUnits: String(r.amountBaseUnits), network: r.network, txHash: r.txHash, counterparty: r.counterparty, occurredAt: r.occurredAt.toISOString() });

/**
 * B240: the Custodian tab on Wallets. Every stored movement the member may read, across the entities in their scope,
 * newest first (at most `limit`). The database scopes the rows too (row-level security, drizzle/0147); an Auditor reads
 * none yet (B239), so the tab is not offered to one.
 */
export async function offchainTransfersInScope(ctx: TenantContext, limit: number | "all" = 500): Promise<OffchainRow[]> {
  const where = offchainScope(ctx);
  if (!where) return [];
  const O = t.offchainTransfers;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const q = tx.select().from(O).where(where).orderBy(desc(O.occurredAt), O.externalId);
    // B380: "all" for the tab's Export CSV, which holds every movement (it stopped at the screen's 500 without saying so)
    return (limit === "all" ? await q : await q.limit(Math.min(Math.max(limit, 1), 1001))).map(toRow);
  }, { read: true });
}

/** Who may read the Custodian tab, and the rows of their entity scope (null: none). */
function offchainScope(ctx: TenantContext) {
  if (!can(ctx.role, "read") || ctx.role === "auditor") throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const O = t.offchainTransfers;
  if (ctx.entityScope && !ctx.entityScope.length) return null;
  return ctx.entityScope ? and(eq(O.orgId, ctx.orgId), inArray(O.entityId, [...ctx.entityScope])) : eq(O.orgId, ctx.orgId);
}

/** B380: how many movements the member may read, for "Showing the newest 500 of N" (read only when there are more). */
export async function offchainCountInScope(ctx: TenantContext): Promise<number> {
  const where = offchainScope(ctx);
  if (!where) return 0;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => (await tx.select({ n: sql<number>`count(*)::int` }).from(t.offchainTransfers).where(where))[0].n, { read: true });
}

/**
 * B241: the chain facts Clearline itself read (never a provider file's claim, `provider_export`) for the hashes these
 * movements name, so the Custodian tab can say whether the chain shows the same movement. One query, read only, inside
 * the member's row-level security; hashes compared as `chainHashKey` does (hex without case or 0x, Solana exactly).
 */
export async function chainFactsForOffchain(ctx: TenantContext, rows: readonly OffchainRow[]): Promise<ChainFactSeen[]> {
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => chainFactsIn(tx, ctx.orgId, rows), { read: true });
}

/** The same read inside a transaction the caller already holds (the month-end pack, B242). */
export async function chainFactsIn(tx: Tx, orgId: string, rows: readonly Pick<OffchainRow, "network" | "txHash">[]): Promise<ChainFactSeen[]> {
  const byNet = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.network || !r.txHash) continue;
    const k = chainHashKey(r.network, r.txHash).slice(r.network.length + 1);
    byNet.set(r.network, (byNet.get(r.network) ?? new Set()).add(k));
  }
  if (!byNet.size) return [];
  const C = t.chainTransfers;
  const conds = [...byNet].map(([net, keys]) => {
    const hash = net === "solana" ? sql`${C.txHash}` : sql`lower(regexp_replace(${C.txHash}, '^0x', ''))`;
    return sql`(${C.network} = ${net} and ${hash} in (${sql.join([...keys].map((k) => sql`${k}`), sql`, `)}))`;
  });
  return (await tx.select({
    network: C.network, txHash: C.txHash, amountBaseUnits: C.amountBaseUnits, decimals: C.decimals, finalised: C.finalised,
  }).from(C).where(and(eq(C.orgId, orgId), ne(C.source, "provider_export"), sql`(${sql.join(conds, sql` or `)})`)))
    .map((f) => ({ ...f, amountBaseUnits: String(f.amountBaseUnits) }));
}

/**
 * B242: the entity's movements of one month for the month-end pack, oldest first, each with what the chain shows. The
 * month is the entity's own local month (its UTC offset), as for the pack's other sections. Inside the caller's
 * transaction, so row-level security decides who reads them (an Auditor reads none, drizzle/0147).
 */
export async function offchainLinesOfMonth(tx: Tx, orgId: string, entityId: string, month: string, utcOffsetMinutes: number): Promise<OffchainLine[]> {
  const y = Number(month.slice(0, 4)), mo = Number(month.slice(5, 7));
  const from = new Date(Date.UTC(y, mo - 1, 1) - utcOffsetMinutes * 60_000), to = new Date(Date.UTC(y, mo, 1) - utcOffsetMinutes * 60_000);
  const O = t.offchainTransfers;
  const rows = (await tx.select().from(O).where(and(eq(O.orgId, orgId), eq(O.entityId, entityId), gte(O.occurredAt, from), lt(O.occurredAt, to)))
    .orderBy(asc(O.occurredAt), O.externalId)).map(toRow);
  return offchainLines(rows, await chainFactsIn(tx, orgId, rows));
}

/** B241: the Custodian tab's lines (and its CSV), each with what the chain shows for it. */
export async function offchainLinesInScope(ctx: TenantContext, limit: number | "all" = 500): Promise<OffchainLine[]> {
  const rows = await offchainTransfersInScope(ctx, limit);
  // the chain facts in slices of 500 movements, so the whole history (the CSV) never builds one huge query
  const facts: ChainFactSeen[] = [];
  for (let i = 0; i < rows.length; i += 500) facts.push(...await chainFactsForOffchain(ctx, rows.slice(i, i + 500)));
  return offchainLines(rows, facts);
}
