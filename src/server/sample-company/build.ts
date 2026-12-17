import "server-only";
import { createHash } from "node:crypto";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import { decodePack } from "@/lib/clearline/sample/pack-codec";
import { SAMPLE_PACK } from "@/lib/clearline/sample/pack";
import { SAMPLE_UNITS, type SampleUnit } from "@/lib/clearline/sample/units";
import type { MerchantEntity } from "@/lib/clearline/merchant";
import * as t from "../db/schema";
import { withProvisioning } from "../db/provisioning";
import type { IngestParts } from "../merchant-store";
import { decideWriteoff, ingestAdapterOutput, proposeWriteoff, runReconciliation } from "../merchant";
import { assignException, evidencePack } from "../merchant-ui";
import { monthEndPack } from "../exports";
import { createTradeCase, importMt700, runTradeCrossCheck, uploadTradeDocument } from "../trade";
import { RequestRefused } from "../errors";
import { type Principal, resolveTenant, type TenantContext, withTenant } from "../tenant";

/**
 * v1/email-access part B: building a SAMPLE COMPANY from the sample pack, one unit at a time (src/lib/clearline/
 * sample/units.ts), through the SAME services the app uses:
 *   setup      the setup wizard's own provisioning functions (prov_add_entity: the APPROVED default policy;
 *              prov_add_bank_account: masked numbers), acting as the builder service account, the company's Admin; then the address
 *              facts, ingested by the fictional Finance person;
 *   day N      that day's rows per entity through ingestAdapterOutput (runtime login, row-level security, the
 *              fictional Finance person's tenant context), then runReconciliation, whose chain verification uses the
 *              sample chain source (src/server/sample-company/chain.ts) at the run's time on the demo calendar;
 *   writeoffs  Finance prepares the 24 oldest write-offs, the fictional Approver (a different person: the preparer
 *              never approves, the database refuses it too) approves the first 10;
 *   assign     every open exception gets Finance as its owner (the engine already gave each its team, reason and
 *              next step);
 *   exports    each entity's month-end pack and evidence packs (PDF, CSV) through the export services (audited);
 *   trade      the two Wool World trade cases through the trade services: the MT700, the clean set (and, for the
 *              planted case, the planted set as new versions), then the cross-check.
 * Every unit is idempotent (idempotency keys, "exists" answers, or a check of what is already there), so a build that
 * stops anywhere resumes where it was. Nothing here bypasses row-level security: the runtime login acts only inside
 * the sample company, as its fictional members.
 */

type PackBase = {
  timezone: string;
  entities: { id: string; name: string; currency: MerchantEntity["functionalCurrency"]; timezone: string; utcOffsetMinutes: number; ledger: "xero" | "quickbooks"; bankAccount: { name: string; last4: string; bankName: string } }[];
  people: { local: string; name: string; role: string }[];
  addressFacts: Record<string, NonNullable<IngestParts["addressFacts"]>>;
  days: { n: number; day: string; runAt: string }[];
  work: { prepare: number; approve: number; approveReason: string };
  exports: { month: string; evidence: ("pdf" | "csv")[] };
  trade: {
    mt700: { fileName: string; text: string };
    clean: { fileName: string; docType: string; text: string }[]; planted: { fileName: string; docType: string; text: string }[];
    cases: { reference: string; title: string; sets: ("clean" | "planted")[]; presentationDate: string; expectedFindings: string[] }[];
  };
};
type PackDay = { n: number; day: string; runAt: string; parts: Record<string, IngestParts> };

let base: Promise<PackBase> | undefined;
export const packBase = () => (base ??= SAMPLE_PACK.base().then((x) => decodePack<PackBase>(x)).catch((e) => { base = undefined; throw e; }));
export const packDay = async (n: number) => decodePack<PackDay>(await SAMPLE_PACK.days[n - 1]());

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** Idempotency keys are per organisation; a long or odd id is hashed into the key's alphabet. */
const k = (...parts: string[]) => `sample:${parts.join(":")}`.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 100) + (parts.join(":").length > 80 ? `:${sha(parts.join(":")).slice(0, 16)}` : "");

/** Who acts in a sample company: its fictional people (by role) and the builder (its Admin while it is built: SAMPLE_BUILDER, drizzle/0111). */
export interface SampleActors { orgId: string; slug: string; operator: Principal; finance: TenantContext; approver: TenantContext }

export async function sampleActors(operator: Principal, orgId: string): Promise<SampleActors> {
  const people = await withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_sample_people", [orgId]));
  const [org] = await withTenant({ userId: operator.userId, orgId }, (tx) => tx.select({ slug: t.organizations.slug }).from(t.organizations).where(eq(t.organizations.id, orgId)), { read: true });
  if (!org) throw new RequestRefused(409, "SAMPLE_NOT_MEMBER", "Only the sample company's Admin (the sample company builder service account, while the company is built) can build it.");
  const as = async (role: string) => {
    const p = people.find((x) => x.role === role);
    if (!p) throw new RequestRefused(409, "SAMPLE_PEOPLE_MISSING", `The sample company has no fictional ${role}.`);
    return resolveTenant({ userId: String(p.user_id), name: String(p.name), email: String(p.email) }, org.slug);
  };
  return { orgId, slug: org.slug, operator, finance: await as("finance"), approver: await as("approver") };
}

/** Run one unit. Returns false when the unit needs another step to finish (it stopped at the time budget). */
export async function runUnit(a: SampleActors, unit: SampleUnit, deadline: number): Promise<boolean> {
  const pack = await packBase();
  switch (unit.kind) {
    case "setup": return setup(a, pack);
    case "day": return day(a, unit.day, unit.entityId);
    case "writeoffs": return writeoffs(a, pack);
    case "assign": return assign(a, deadline);
    case "exports": return exportsOf(a, pack, unit.entityId);
    case "trade": return trade(a, pack, unit.reference);
  }
}

async function setup(a: SampleActors, pack: PackBase): Promise<boolean> {
  // the setup wizard's own functions, as the company's Admin (the builder service account); each answers "exists" when run again
  await withProvisioning({ userId: a.operator.userId, orgId: a.orgId }, async (tx) => {
    const [row] = await tx.call("prov_setup_state", []);
    const steps = (row?.prov_setup_state as { steps?: Record<string, unknown> } | undefined)?.steps ?? {};
    if ("finish" in steps) return;
    for (const e of pack.entities) {
      await tx.call("prov_add_entity", [e.id, e.name, e.currency, e.timezone, e.utcOffsetMinutes, e.ledger]);
      await tx.call("prov_add_bank_account", [e.id, e.bankAccount.name, e.currency, e.bankAccount.last4, e.bankAccount.bankName, null]);
    }
    for (const step of ["entities", "ledger", "bank_accounts", "tolerance", "finish"]) if (!(step in steps)) await tx.call("prov_mark_step", [step]);
  });
  for (const e of pack.entities) await ingestAdapterOutput(a.finance, e.id, { addressFacts: pack.addressFacts[e.id] ?? [] }, k("facts", e.id));
  return true;
}

async function day(a: SampleActors, n: number, entityId: string): Promise<boolean> {
  const d = await packDay(n);
  const parts = d.parts[entityId] ?? {};
  if (Object.keys(parts).length) await ingestAdapterOutput(a.finance, entityId, parts, k("ingest", String(n), entityId), { bankSource: "seed_fictional" });
  // the run the next morning (01:00 UTC), on the demo calendar: chain reads see what had happened by then. A run
  // already recorded under its key (a step that crashed before its progress was written) is not started again: its
  // chain verification would append a second set of chain reads (fix/sample-company-server-build)
  const key = k("run", String(n), entityId);
  const [had] = await withTenant({ userId: a.finance.userId, orgId: a.orgId }, (tx) => tx.select({ n: count() }).from(t.idempotencyRecords)
    .where(and(eq(t.idempotencyRecords.orgId, a.orgId), eq(t.idempotencyRecords.key, key))), { read: true });
  if (!had.n) await runReconciliation(a.finance, entityId, key, { now: new Date(d.runAt), trigger: "schedule" });
  return true;
}

async function writeoffs(a: SampleActors, pack: PackBase): Promise<boolean> {
  // the oldest write-offs that were proposed by the runs (superseded ones never count), in a stable order on resume
  const wos = await withTenant({ userId: a.finance.userId, orgId: a.orgId }, (tx) => tx.select({ id: t.writeoffProposals.id }).from(t.writeoffProposals)
    .where(and(eq(t.writeoffProposals.orgId, a.orgId), inArray(t.writeoffProposals.status, ["proposed", "awaiting_approval", "approved", "rejected"]))).orderBy(asc(t.writeoffProposals.id)), { read: true });
  for (const [i, w] of wos.slice(0, pack.work.prepare).entries()) {
    const r = await proposeWriteoff(a.finance, w.id, k("wo", String(i)));
    if (i < pack.work.approve) await decideWriteoff(a.approver, r.body.requestId, { decision: "approve", reason: pack.work.approveReason, payloadSha256: r.body.payloadSha256 }, k("wo-ok", String(i)));
  }
  return true;
}

async function assign(a: SampleActors, deadline: number): Promise<boolean> {
  const open = await withTenant({ userId: a.finance.userId, orgId: a.orgId }, (tx) => tx.select({ id: t.reconExceptions.id }).from(t.reconExceptions)
    .where(and(eq(t.reconExceptions.orgId, a.orgId), eq(t.reconExceptions.status, "open"), isNull(t.reconExceptions.ownerUserId))).orderBy(asc(t.reconExceptions.id)), { read: true });
  for (const x of open) {
    if (Date.now() > deadline) return false;
    await assignException(a.finance, x.id, { ownerUserId: a.finance.userId }, k("assign", sha(x.id).slice(0, 24)));
  }
  return true;
}

async function exportsOf(a: SampleActors, pack: PackBase, entityId: string): Promise<boolean> {
  // exports are not idempotent requests (each download is audited): skip the ones this entity already has
  const done = async (action: string) => (await withTenant({ userId: a.finance.userId, orgId: a.orgId }, (tx) => tx.select({ n: count() }).from(t.auditEvents)
    .where(and(eq(t.auditEvents.orgId, a.orgId), eq(t.auditEvents.action, action), eq(t.auditEvents.entityId, entityId))), { read: true }))[0].n;
  if (!(await done("merchant_month_end_pack_exported"))) await monthEndPack(a.finance, entityId, pack.exports.month);
  const have = await done("merchant_evidence_pack_exported");
  for (const [i, format] of pack.exports.evidence.entries()) if (i >= have) await evidencePack(a.finance, { kind: "month", entityId, month: pack.exports.month }, format);
  return true;
}

async function trade(a: SampleActors, pack: PackBase, reference: string): Promise<boolean> {
  const c = pack.trade.cases.find((x) => x.reference === reference);
  if (!c) throw new Error(`sample pack: no trade case ${reference}`);
  const ctx = a.finance;
  const id = (await createTradeCase(ctx, { reference: c.reference, title: c.title }, k("trade", c.reference))).body.id;
  const bytes = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
  await importMt700(ctx, id, { fileName: pack.trade.mt700.fileName, bytes: bytes(pack.trade.mt700.text) }, k("trade-mt700", c.reference));
  for (const set of c.sets) {
    for (const f of pack.trade[set]) {
      try {
        await uploadTradeDocument(ctx, id, { docType: f.docType, fileName: f.fileName, bytes: bytes(f.text) }, k("trade-doc", c.reference, set, f.docType));
      } catch (e) { if (!/same file/.test((e as Error).message)) throw e; } // a planted document identical to the clean one is not a new version
    }
  }
  await runTradeCrossCheck(ctx, id, { presentationDate: c.presentationDate }, k("trade-check", c.reference));
  return true;
}

export { SAMPLE_UNITS };
