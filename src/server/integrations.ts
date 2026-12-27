import "server-only";
import { and, count, eq, ne } from "drizzle-orm";
import { ledgerEnv } from "@/lib/accounting/connect/providers";
import { isSampleCompanyMode } from "@/lib/clearline/data-mode";
import { ledgerRows, syncLog } from "@/lib/clearline/merchant/integrations-view";
import { connectorRows } from "@/lib/clearline/merchant/overview";
import { FILE_TYPE_LABELS, statusLabel } from "@/lib/clearline/upload-words";
import { networkSync } from "@/lib/clearline/merchant/sync-view";
import { can } from "./authz";
import { syncRecords } from "./chain-sync-status";
import * as t from "./db/schema";
import { listLedgerConnections, listLedgerDrafts } from "./ledger-connect";
import { listLedgerPostings, xeroPostingEnabled } from "./ledger-posting";
import { sourceFreshness } from "./merchant-ui";
import { dataModeOf } from "./mapping-templates";
import { networkConfigOf } from "./network-config";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";
import { listUploads } from "./uploads";

/**
 * v4 M3b: every source and system with its stored state, and one log of files in and journals out. Read-only: it only
 * gathers what the Overview, Uploads and Ledger pages already read, with the member's entity scope on every row.
 */
export async function integrationsView(ctx: TenantContext) {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const [fresh, conns, postings, drafts, { uploads }, chain] = await Promise.all([
    sourceFreshness(ctx), listLedgerConnections(ctx), listLedgerPostings(ctx), listLedgerDrafts(ctx), listUploads(ctx),
    withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
      const c = t.chainTransfers;
      const facts = (await tx.select({ network: c.network, block: c.block, source: c.source, blockTime: c.blockTime, fetchedAt: c.fetchedAt, observedAt: c.observedAt, entityId: c.entityId }).from(c)
        .where(and(eq(c.orgId, ctx.orgId), ne(c.source, "provider_export")))).filter((f) => inEntityScope(ctx, f.entityId));
      const wallets = (await tx.select({ network: t.entityWallets.network, entityId: t.entityWallets.entityId }).from(t.entityWallets)
        .where(and(eq(t.entityWallets.orgId, ctx.orgId), eq(t.entityWallets.status, "active")))).filter((w) => inEntityScope(ctx, w.entityId));
      // B246: the stored custodian and exchange files, one row per import (B239 stores a file in one transaction, so its
      // movements share one import time); row-level security keeps an Auditor's empty (drizzle/0147)
      const O = t.offchainTransfers;
      const offchain = (await tx.select({ kind: O.kind, source: O.source, entityId: O.entityId, importedAt: O.importedAt, movements: count() }).from(O)
        .where(eq(O.orgId, ctx.orgId)).groupBy(O.kind, O.source, O.entityId, O.importedAt))
        .filter((f) => inEntityScope(ctx, f.entityId) && (f.kind === "custodian" || f.kind === "exchange"))
        .map((f) => ({ kind: f.kind as "custodian" | "exchange", source: f.source, entityId: f.entityId, importedAt: f.importedAt.toISOString(), movements: Number(f.movements) }));
      const depth = Object.fromEntries((await networkConfigOf(tx, ctx.orgId)).map((n) => [n.network, n.confirmationsRequired]));
      return { offchain, fictional: isSampleCompanyMode((await dataModeOf(tx, ctx.orgId)).dataMode), depth, sync: networkSync(await syncRecords(tx, ctx), Date.now()), wallets: wallets.map((w) => w.network), facts: facts.map((f) => ({ network: f.network, block: f.block, source: f.source, blockTime: f.blockTime.toISOString(), readAt: (f.fetchedAt ?? f.observedAt)?.toISOString() ?? null })) };
    }, { read: true }),
  ]);
  const scoped = <T extends { entityId: string | null }>(rows: readonly T[]) => rows.filter((r) => inEntityScope(ctx, r.entityId));
  return {
    // the month only feeds the per-month event count, which this screen does not show
    sources: connectorRows({ facts: chain.facts, walletNetworks: chain.wallets, depth: chain.depth, month: "", utcOffsetMinutes: 0, provider: fresh.provider, bank: fresh.bank, sync: chain.sync, fictional: chain.fictional,
      offchain: chain.offchain.map((f) => ({ kind: f.kind, occurredAt: f.importedAt, importedAt: f.importedAt })) }),
    ledgers: ledgerRows(conns, !!ledgerEnv(), xeroPostingEnabled()),
    log: syncLog({
      uploads: uploads.map((u) => ({ id: u.id, at: u.createdAt, type: FILE_TYPE_LABELS[u.fileType], name: u.originalName, status: u.status, statusLabel: statusLabel(u.status), accepted: u.counts.accepted + u.counts.warning, rejected: u.counts.rejected, entityId: u.entityId })),
      postings: scoped(postings), drafts: scoped(drafts), connections: conns, offchain: chain.offchain,
    }),
  };
}
