import "server-only";
import { and, eq, ne } from "drizzle-orm";
import type { JournalEntry, JournalEntryLine, JournalStatus } from "@/lib/clearline/merchant/journal-view";
import { can } from "./authz";
import * as t from "./db/schema";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

/** v4 M3b: every current journal proposal (replaced ones left out), newest first. Read-only, RLS-scoped, entity scope on every entry. */
export async function journalEntries(ctx: TenantContext): Promise<JournalEntry[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const p = t.merchantJournalProposals;
  const rows = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.select().from(p).where(and(eq(p.orgId, ctx.orgId), ne(p.status, "superseded"))), { read: true });
  return rows.filter((r) => inEntityScope(ctx, r.entityId)).map((r) => {
    const ev = r.evidenceRefs as { memo?: string; entryDate?: string };
    return {
      id: r.id, entityId: r.entityId, date: ev.entryDate ?? null, currency: r.currency, status: r.status as JournalStatus, memo: ev.memo ?? "",
      lines: (r.lines as (Pick<JournalEntryLine, "side" | "account" | "amountMinor"> & Partial<JournalEntryLine>)[]).map((l) => ({ side: l.side, account: l.account, amountMinor: l.amountMinor, orderId: l.orderId ?? null, batchId: l.batchId ?? null, onApproval: l.onApproval ?? null })),
    };
  }).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.id.localeCompare(b.id));
}
