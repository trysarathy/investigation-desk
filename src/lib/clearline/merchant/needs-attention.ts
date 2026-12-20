import type { RailInput } from "@/components/ui/rail";

/**
 * v3 §10 screen 2 "Needs attention" table on the Close cockpit (D3 part 3, decision B51): the open exceptions of the
 * month plus the suggested matches waiting for a person, each with its clear line, a status chip, the invoice amount
 * and the signed residual. Pure; every value comes from the stored match record or the exception row (nothing
 * invented). An amount that needs a recorded rate stays null and is said as such, never 0.
 */
export interface AttentionItem {
  /** The exception's id, or null for a suggested match without an exception. */
  exceptionId: string | null;
  orderId: string | null;
  typeLabel: string;
  /** The exception's stored status ("open", "in_review"), or "review" for a suggested match waiting for a person. */
  status: "open" | "in_review" | "review";
  /** True when a resolution is waiting for a second person's approval. */
  awaitingApproval: boolean;
  owner: string;
  openedAt: string | null;
  /** Invoice amount in the entity's minor units; null when it needs a recorded rate or no payment is named. */
  invoiceMinor: string | null;
  /** What was credited against the invoice, entity minor units; null when unknown. */
  receivedMinor: string | null;
  /** Received minus expected, signed (negative = short, positive = over); null when unknown. */
  residualMinor: string | null;
  rail: RailInput | null;
}

export interface AttentionRow extends AttentionItem {
  key: string;
  href: string;
  ageDays: number | null;
  chip: { kind: "exception" | "needs_review" | "awaiting_evidence"; label: string };
}

const DAY = 86_400_000;
const abs = (x: string | null) => (x === null ? -1n : BigInt(x) < 0n ? -BigInt(x) : BigInt(x));

/** Signed residual from the stored ledger: what was paid over, or minus the open balance. */
export function signedResidual(l: { openBalanceMinor?: string | number | null; customerOverpaymentMinor?: string | number | null }, unknown: boolean): string | null {
  if (unknown) return null;
  const open = BigInt(l.openBalanceMinor ?? 0);
  return (open !== 0n ? -open : BigInt(l.customerOverpaymentMinor ?? 0)).toString();
}

function chipOf(i: AttentionItem): AttentionRow["chip"] {
  if (i.awaitingApproval) return { kind: "awaiting_evidence", label: `${i.typeLabel} · awaiting approval` };
  if (i.status === "review") return { kind: "needs_review", label: "Needs review" };
  if (i.status === "in_review") return { kind: "needs_review", label: `${i.typeLabel} · in review` };
  return { kind: "exception", label: i.typeLabel };
}

/**
 * Largest known residual first (unknown amounts after the known ones), then the oldest; at most `limit` rows. The
 * total is returned so the page can say "N more" and link to the full inbox.
 */
export function needsAttention(items: readonly AttentionItem[], refMs: number, limit = 8): { rows: AttentionRow[]; total: number } {
  const rows = items.map((i): AttentionRow => ({
    ...i,
    key: i.exceptionId ?? `review:${i.orderId}`,
    href: i.exceptionId ? `/control/merchant/exceptions/${encodeURIComponent(i.exceptionId)}` : `/control/merchant/payments/${encodeURIComponent(i.orderId ?? "")}`,
    ageDays: i.openedAt ? Math.max(0, Math.floor((refMs - Date.parse(i.openedAt)) / DAY)) : null,
    chip: chipOf(i),
  }));
  rows.sort((a, b) => {
    const d = abs(b.residualMinor) - abs(a.residualMinor);
    if (d !== 0n) return d > 0n ? 1 : -1;
    return (b.ageDays ?? -1) - (a.ageDays ?? -1) || a.key.localeCompare(b.key);
  });
  return { rows: rows.slice(0, limit), total: rows.length };
}
