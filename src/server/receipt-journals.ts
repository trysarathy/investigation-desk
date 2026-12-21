import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { proposeReceiptJournal, receiptJournalId } from "@/lib/clearline/merchant/receipt-journal";
import type { ReceiptRef } from "@/lib/clearline/merchant/receipt";
import { canonical } from "./control";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { dataModeOf } from "./mapping-templates";
import { plain } from "./merchant-store";
import { lockedPayments } from "./period-close";
import { matchedReceipts } from "./receipts";

/**
 * v4 P3 (B99): writes the journal proposals of an entity's matched receipts (receipt-journal.ts), when a match is
 * approved (`only` that payment) and again in every run. Proposals only, pending sign-off; nothing is posted.
 *
 * Returns the ids that stand. A run replaces every other proposal, so an entry goes when its match stops counting (the
 * chain took the transfer back) and comes back with it. An entry a person already approved or exported is never
 * rewritten, and nothing is written into a locked month.
 */
export async function writeReceiptJournals(tx: Tx, orgId: string, entityId: string, only?: ReceiptRef): Promise<{ ids: string[]; lockedMonths: string[] }> {
  const onlyId = only && receiptJournalId(only);
  const wanted = (await matchedReceipts(tx, orgId)).filter((r) => r.entity.id === entityId && (!onlyId || receiptJournalId(r) === onlyId)).flatMap((r) => proposeReceiptJournal(r) ?? []);
  const p = t.merchantJournalProposals, ids = [...new Set([...wanted.map((j) => j.id), ...(onlyId ? [onlyId] : [])])];
  if (!ids.length) return { ids: [], lockedMonths: [] };
  const stored = new Map((await tx.select().from(p).where(and(eq(p.orgId, orgId), inArray(p.id, ids)))).map((j) => [j.id, j]));
  const { periods } = await lockedPayments(tx, orgId, entityId), { label } = await dataModeOf(tx, orgId);
  const lockedMonths = new Set<string>();
  for (const j of wanted) {
    const month = j.entryDate!.slice(0, 7), old = stored.get(j.id);
    if (periods.has(month)) { lockedMonths.add(month); continue; }
    if (old && old.status !== "proposed" && old.status !== "superseded") continue;
    const row = { entityId, pattern: j.kind as string, lines: plain(j.lines) as object, currency: j.currency as string,
      evidenceRefs: plain({ ...j.evidence, ruleId: j.ruleId, entryDate: j.entryDate, memo: j.memo, requiresApprovalOf: null, label }) as object };
    if (!old) await tx.insert(p).values({ orgId, id: j.id, ...row });
    else if (old.status === "superseded" || canonical({ entityId: old.entityId, pattern: old.pattern, lines: old.lines, currency: old.currency, evidenceRefs: old.evidenceRefs }) !== canonical(row)) {
      await tx.update(p).set({ ...row, status: "proposed" }).where(and(eq(p.orgId, orgId), eq(p.id, j.id)));
    }
  }
  // a newer match that books nothing (another currency) replaces the entry of the one before it
  const gone = onlyId && !wanted.length ? stored.get(onlyId) : undefined;
  if (gone?.status === "proposed" && !periods.has(((gone.evidenceRefs as { entryDate?: string }).entryDate ?? "").slice(0, 7))) await tx.update(p).set({ status: "superseded" }).where(and(eq(p.orgId, orgId), eq(p.id, gone.id)));
  return { ids: wanted.map((j) => j.id), lockedMonths: [...lockedMonths] };
}
