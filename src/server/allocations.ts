import "server-only";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import * as t from "./db/schema";
import { can, type Permission } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { AccessDenied, inEntityScope, requireEntity, type TenantContext, withTenant } from "./tenant";
import { stampNow } from "./live-clock";
import { loadReconcileInput } from "./merchant-store";
import { paymentKeyOf, suggestAllocations, type OpenInvoice, type Suggestion } from "@/lib/clearline/merchant/allocate";

/**
 * B1: split payments. An allocation says which part of a payment (a chain transfer Clearline read itself, never a
 * provider's claim) settles which invoice. One payment can settle several invoices and one invoice can be settled by
 * several payments. Payment Operations or Finance propose; a different person, an Approver, confirms. The database
 * (0103) enforces the same: one's own allocation cannot be confirmed, a payment is never allocated beyond its amount,
 * and a row only moves proposed → confirmed → released. Amounts are integers: token base units and fiat minor units.
 */

const units = z.string().regex(/^[1-9]\d{0,77}$/, "a whole number of base units, more than 0");
const minor = z.string().regex(/^\d{1,78}$/, "a whole number of minor units");
export const ProposeInput = z.object({
  paymentKey: z.string().min(3).max(400),
  parts: z.array(z.object({ orderId: z.string().min(1).max(200), amountBaseUnits: units, amountMinor: minor }).strict()).min(1).max(50),
  reason: z.string().trim().min(5).max(500),
  source: z.enum(["person", "suggestion"]).default("person"),
}).strict();
export const ReleaseInput = z.object({ reason: z.string().trim().min(5).max(500) }).strict();

const need = (ctx: TenantContext, p: Permission) => { if (!can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`); };
const tenant = (ctx: TenantContext) => ({ userId: ctx.userId, orgId: ctx.orgId });

/** A database refusal (0103) as the error a person reads; anything else is rethrown. */
function refusal(e: unknown): never {
  const err = e as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = err.cause?.code ?? err.code, msg = err.cause?.message ?? err.message ?? "";
  if (/ALLOCATION_EXCEEDS_PAYMENT/.test(msg)) throw new RequestRefused(409, "ALLOCATION_EXCEEDS_PAYMENT", msg.replace(/^.*ALLOCATION_EXCEEDS_PAYMENT: /, "This payment cannot cover it: "));
  if (code === "23505") throw new RequestRefused(409, "ALLOCATION_EXISTS", "This payment already has an allocation to that invoice. Release it first to change it.");
  if (code === "23514" && /two_people/.test(msg)) throw new RequestRefused(403, "ALLOCATION_OWN", "You proposed this allocation, so another person must confirm it.");
  throw e;
}

/** Propose how a payment is split across invoices of one entity (all parts at once). */
export async function proposeAllocations(ctx: TenantContext, entityId: string, input: z.input<typeof ProposeInput>, idempotencyKey: string) {
  need(ctx, "allocation_prepare");
  requireEntity(ctx, entityId);
  const v = ProposeInput.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  const [network, txHash, logIndex] = v.paymentKey.split("|");
  if (!network || !txHash || !/^\d{1,9}$/.test(logIndex ?? "")) throw new RequestRefused(422, "ALLOCATION_BAD_PAYMENT", "A payment is named network|transaction hash|log index.");
  return withTenant(tenant(ctx), (tx) => idempotent(tx, ctx, key, { op: "allocation_propose", entityId, ...v }, async () => {
    const [fact] = await tx.select({ amount: t.chainTransfers.amountBaseUnits }).from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.entityId, entityId),
      eq(t.chainTransfers.source, "chain_client"), eq(t.chainTransfers.network, network), eq(t.chainTransfers.txHash, txHash), eq(t.chainTransfers.logIndex, Number(logIndex))));
    if (!fact) throw new AccessDenied(404, "Not found.");
    const paymentUnits = BigInt(fact.amount);
    const ids = [...new Set(v.parts.map((p) => p.orderId))];
    if (ids.length !== v.parts.length) throw new RequestRefused(422, "ALLOCATION_DUPLICATE_ORDER", "Name each invoice once.");
    const inv = await tx.select({ orderId: t.invoices.orderId, currency: t.invoices.currency }).from(t.invoices)
      .where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.entityId, entityId), inArray(t.invoices.orderId, ids)));
    const missing = ids.find((id) => !inv.some((i) => i.orderId === id));
    if (missing) throw new RequestRefused(422, "ALLOCATION_UNKNOWN_ORDER", `Invoice ${missing} is not in ${entityId}.`);
    const total = v.parts.reduce((a, p) => a + BigInt(p.amountBaseUnits), 0n);
    if (total > paymentUnits) throw new RequestRefused(422, "ALLOCATION_EXCEEDS_PAYMENT", `The parts add up to ${total} base units; the payment is ${paymentUnits}.`);
    const now = stampNow();
    const rows = await tx.insert(t.paymentAllocations).values(v.parts.map((p) => ({
      orgId: ctx.orgId, entityId, paymentKey: v.paymentKey, paymentBaseUnits: paymentUnits.toString(), orderId: p.orderId, amountBaseUnits: p.amountBaseUnits, amountMinor: p.amountMinor,
      currency: inv.find((i) => i.orderId === p.orderId)!.currency, source: v.source, reason: v.reason, proposedBy: ctx.userId, proposedAt: now,
    }))).returning({ id: t.paymentAllocations.id }).catch(refusal);
    await serverAudit(tx, ctx, "allocation_proposed", "merchant_entity", entityId, `Payment ${v.paymentKey} split across ${v.parts.map((p) => `${p.orderId} (${p.amountBaseUnits})`).join(", ")}`,
      { paymentKey: v.paymentKey, parts: v.parts, reason: v.reason, source: v.source });
    return { status: 201, body: { ids: rows.map((r) => r.id), entityId, paymentKey: v.paymentKey, status: "proposed" } };
  }));
}

async function loadOne(ctx: TenantContext, tx: Parameters<Parameters<typeof withTenant>[1]>[0], id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new AccessDenied(404, "Not found.");
  const [a] = await tx.select().from(t.paymentAllocations).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.id, id)));
  if (!a || !inEntityScope(ctx, a.entityId)) throw new AccessDenied(404, "Not found.");
  return a;
}

/** An Approver confirms another person's proposed allocation. */
export async function confirmAllocation(ctx: TenantContext, id: string, idempotencyKey: string) {
  need(ctx, "allocation_confirm");
  const key = IdempotencyKey.parse(idempotencyKey);
  return withTenant(tenant(ctx), (tx) => idempotent(tx, ctx, key, { op: "allocation_confirm", id }, async () => {
    const a = await loadOne(ctx, tx, id);
    if (a.status !== "proposed") throw new RequestRefused(409, "ALLOCATION_NOT_PROPOSED", `This allocation is ${a.status}.`);
    if (a.proposedBy === ctx.userId) throw new RequestRefused(403, "ALLOCATION_OWN", "You proposed this allocation, so another person must confirm it.");
    await tx.update(t.paymentAllocations).set({ status: "confirmed", confirmedBy: ctx.userId, confirmedAt: stampNow() })
      .where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.id, id))).catch(refusal);
    await serverAudit(tx, ctx, "allocation_confirmed", "merchant_entity", a.entityId, `Confirmed: ${a.amountBaseUnits} base units of ${a.paymentKey} settle ${a.orderId}`, { id, paymentKey: a.paymentKey, orderId: a.orderId });
    return { status: 200, body: { id, status: "confirmed" } };
  }));
}

/** Withdraw (proposed) or undo (confirmed) an allocation. Kept as history. */
export async function releaseAllocation(ctx: TenantContext, id: string, input: z.input<typeof ReleaseInput>, idempotencyKey: string) {
  if (!can(ctx.role, "allocation_prepare") && !can(ctx.role, "allocation_confirm")) need(ctx, "allocation_prepare");
  const v = ReleaseInput.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return withTenant(tenant(ctx), (tx) => idempotent(tx, ctx, key, { op: "allocation_release", id, ...v }, async () => {
    const a = await loadOne(ctx, tx, id);
    if (a.status === "released") throw new RequestRefused(409, "ALLOCATION_RELEASED", "This allocation is already released.");
    await tx.update(t.paymentAllocations).set({ status: "released", releasedBy: ctx.userId, releasedAt: stampNow(), releaseReason: v.reason })
      .where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.id, id))).catch(refusal);
    await serverAudit(tx, ctx, "allocation_released", "merchant_entity", a.entityId, `Released: ${a.paymentKey} → ${a.orderId}`, { id, reason: v.reason, was: a.status });
    return { status: 200, body: { id, status: "released" } };
  }));
}

/**
 * The allocations of an entity's payments and invoices (released ones too, as history), with what is left:
 * of each payment (base units not allocated by any active allocation) and of each invoice (its amount less what
 * confirmed allocations settle; negative = over-allocated).
 */
export async function allocationsOf(ctx: TenantContext, entityId: string) {
  need(ctx, "read");
  requireEntity(ctx, entityId);
  return withTenant(tenant(ctx), async (tx) => {
    const rows = await tx.select().from(t.paymentAllocations).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.entityId, entityId)))
      .orderBy(asc(t.paymentAllocations.paymentKey), asc(t.paymentAllocations.orderId), asc(t.paymentAllocations.proposedAt));
    const active = rows.filter((r) => r.status !== "released");
    const orders = [...new Set(active.map((r) => r.orderId))];
    const inv = orders.length ? await tx.select({ orderId: t.invoices.orderId, amountMinor: t.invoices.amountMinor }).from(t.invoices)
      .where(and(eq(t.invoices.orgId, ctx.orgId), inArray(t.invoices.orderId, orders), ne(t.invoices.entityId, ""))) : [];
    const payments = new Map<string, { paymentKey: string; amountBaseUnits: bigint; remainingBaseUnits: bigint }>();
    for (const r of active) {
      const p = payments.get(r.paymentKey) ?? { paymentKey: r.paymentKey, amountBaseUnits: BigInt(r.paymentBaseUnits), remainingBaseUnits: BigInt(r.paymentBaseUnits) };
      p.remainingBaseUnits -= BigInt(r.amountBaseUnits);
      payments.set(r.paymentKey, p);
    }
    const invoices = orders.map((o) => {
      const amount = inv.find((i) => i.orderId === o)?.amountMinor ?? null;
      const settled = active.filter((r) => r.orderId === o && r.status === "confirmed").reduce((a, r) => a + BigInt(r.amountMinor), 0n);
      return { orderId: o, amountMinor: amount, settledMinor: settled, remainingMinor: amount === null ? null : amount - settled };
    });
    // B3: each payment's token (decimals and symbol), to show its parts as amounts rather than base units
    const units: Record<string, { decimals: number; symbol: string }> = {};
    const keys = [...new Set(rows.map((r) => r.paymentKey))];
    if (keys.length) {
      const facts = await tx.select({ network: t.chainTransfers.network, txHash: t.chainTransfers.txHash, logIndex: t.chainTransfers.logIndex, decimals: t.chainTransfers.decimals, contract: t.chainTransfers.tokenContract })
        .from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.source, "chain_client"), inArray(t.chainTransfers.txHash, keys.map((k) => k.split("|")[1]))));
      const tokens = await tx.select({ network: t.tokenConfig.network, contract: t.tokenConfig.contract, symbol: t.tokenConfig.symbol }).from(t.tokenConfig);
      for (const f of facts) {
        const k = `${f.network}|${f.txHash}|${f.logIndex}`;
        const sym = tokens.find((x) => x.network === f.network && x.contract.toLowerCase() === f.contract.toLowerCase())?.symbol;
        if (keys.includes(k) && sym) units[k] = { decimals: f.decimals, symbol: sym };
      }
    }
    return { allocations: rows, payments: [...payments.values()], invoices, units };
  }, { read: true });
}

/**
 * B2: a suggested split of one payment Clearline read on chain, across the entity's open invoices that are not matched
 * yet (see allocate.ts). Read-only: it proposes nothing by itself; a person adopts it with proposeAllocations
 * (source "suggestion") and another person confirms it.
 */
export async function suggestionFor(ctx: TenantContext, entityId: string, paymentKey: string): Promise<{ paymentKey: string; suggestion: Suggestion }> {
  need(ctx, "allocation_prepare");
  requireEntity(ctx, entityId);
  return withTenant(tenant(ctx), async (tx) => {
    const input = await loadReconcileInput(tx, ctx.orgId, entityId);
    const t0 = input.transfers.find((x) => x.source === "chain_client" && paymentKeyOf(x) === paymentKey);
    if (!t0) throw new AccessDenied(404, "Not found.");
    const issued = new Map((await tx.select({ orderId: t.invoices.orderId, issuedAt: t.invoices.issuedAt }).from(t.invoices)
      .where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.entityId, entityId)))).map((r) => [r.orderId, r.issuedAt.toISOString()]));
    const matched = new Set((await tx.select({ orderId: t.matchRecords.orderId }).from(t.matchRecords).innerJoin(t.invoices, and(eq(t.invoices.orgId, t.matchRecords.orgId), eq(t.invoices.orderId, t.matchRecords.orderId)))
      .where(and(eq(t.matchRecords.orgId, ctx.orgId), eq(t.invoices.entityId, entityId), eq(t.matchRecords.decision, "matched")))).map((r) => r.orderId));
    const confirmed = (o: string) => (input.allocations ?? []).filter((a) => a.orderId === o).reduce((s, a) => s + a.amountMinor, 0n);
    const dep = (addr: string) => addr.toLowerCase() === t0.to.toLowerCase();
    const referencedOrderId = input.quotes.find((q) => dep(q.depositAddress))?.orderId ?? input.paymentLinks.find((l) => dep(l.depositAddress))?.orderId;
    const open: OpenInvoice[] = input.invoices.filter((i) => i.status === "open" && !i.price && !matched.has(i.orderId)).flatMap((i) => {
      const q = input.quotes.filter((x) => x.orderId === i.orderId && !x.unknown?.length).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
      const remainingMinor = i.amountMinor - confirmed(i.orderId);
      // the quote's token amount, scaled to what is still owed (integer, rounded down)
      return [{ orderId: i.orderId, currency: i.currency, issuedAt: issued.get(i.orderId) ?? "", remainingMinor,
        quote: q && i.amountMinor > 0n ? { token: q.token, quotedBaseUnits: (q.quotedBaseUnits * remainingMinor) / i.amountMinor, rate: q.rate } : undefined }];
    });
    return { paymentKey, suggestion: suggestAllocations({ paymentKey, amountBaseUnits: t0.amountBaseUnits, token: { network: t0.network, contract: t0.tokenContract }, referencedOrderId }, open, input.policy, t0.decimals) };
  }, { read: true });
}
