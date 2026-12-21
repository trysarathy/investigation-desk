import "server-only";
import { and, eq, ne } from "drizzle-orm";
import { depthRows, walletViews } from "@/lib/clearline/merchant/wallets-view";
import { syncView } from "@/lib/clearline/merchant/sync-view";
import { can } from "./authz";
import { syncRecords } from "./chain-sync-status";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";
import { networkConfigOf } from "./network-config";
import { withProvisioning } from "./db/provisioning";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M3b (mockup 06-wallets): the listed wallets, the addresses seen in stored on-chain transfers, and the
 * confirmation depths. Read-only and RLS-scoped, with the member's entity scope on every row. Provider claims are left
 * out in the query; addresses come from their sealed copies.
 */
export async function walletsView(ctx: TenantContext, now: number) {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const wallets = (await tx.select().from(t.entityWallets).where(eq(t.entityWallets.orgId, ctx.orgId)).orderBy(t.entityWallets.entityId, t.entityWallets.network, t.entityWallets.label))
      .filter((w) => inEntityScope(ctx, w.entityId));
    const facts = (await openRows(tx, ctx.orgId, "chain_transfers", await tx.select().from(t.chainTransfers)
      .where(and(eq(t.chainTransfers.orgId, ctx.orgId), ne(t.chainTransfers.source, "provider_export"))))).filter((f) => inEntityScope(ctx, f.entityId));
    const tokens = await tx.select({ network: t.tokenConfig.network, contract: t.tokenConfig.contract, symbol: t.tokenConfig.symbol }).from(t.tokenConfig);
    const sync = new Map((await syncRecords(tx, ctx)).map((r) => [r.walletId, syncView(r, Date.now())]));
    return {
      rows: walletViews({
        wallets, tokens, now, sync,
        facts: facts.map((f) => ({ network: f.network, txHash: f.txHash, logIndex: f.logIndex, amountBaseUnits: f.amountBaseUnits, decimals: f.decimals, blockTime: f.blockTime.toISOString(), source: f.source,
          entityId: f.entityId, tokenContract: f.tokenContract, from: f.fromAddress, to: f.toAddress, block: f.block, readAt: (f.fetchedAt ?? null)?.toISOString() ?? null })),
      }),
      depths: depthRows(await networkConfigOf(tx, ctx.orgId), process.env),
    };
  }, { read: true });
}

/** The confirmation-depth table alone (Settings): the configuration only, no transfer is loaded. */
export async function depthsView(ctx: TenantContext) {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => depthRows(await tx.select().from(t.networkConfig), process.env), { read: true });
}

/**
 * Whether this member may change the wallet list here. Nothing is loosened: the same Setup calls do the writing, and the
 * database refuses them for anyone but an Admin with every entity, and once setup is finished (prov_open_admin_org).
 */
export type WalletAdmin = "open" | "finished" | "operator" | "read_only";
export async function walletAdmin(ctx: TenantContext): Promise<WalletAdmin> {
  if (!can(ctx.role, "manage_members") || ctx.entityScope !== null) return "read_only";
  if (!process.env.DATABASE_PROVISIONING_URL && process.env.CLEARLINE_DB_FROM_NEON !== "1") return "operator";
  const [state] = await withProvisioning({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.call("prov_setup_state", []));
  return (state.prov_setup_state as { steps: Record<string, string> }).steps.finish ? "finished" : "open";
}
