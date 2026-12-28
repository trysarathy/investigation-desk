import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { can, type Permission } from "./authz";
import { IdempotencyKey, canonical, idempotent, serverAudit } from "./control";
import { memberNames } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { RequestRefused } from "./errors";
import { StorageRefused, uploadStorage, type UploadStorage } from "./storage";
import { sanitiseFileName } from "./uploads";
import { CROSS_CHECK_VERSION, crossCheck } from "@/lib/trade/cross-check";
import { TRADE_MAX_FILE_BYTES, TradeDocumentError, cleanFields, sniffTradeFile, structuredFields } from "@/lib/trade/document-file";
import { parseMt700 } from "@/lib/trade/mt700";
import { displayTradeAmount, isTradeCurrency, parseQuantity, parseTradeAmount, TradeMoneyError } from "@/lib/trade/money";
import { paidStatus, type PaidLine } from "@/lib/trade/paid";
import { DEFAULT_INSURANCE_COVER_PCT, DEFAULT_PRESENTATION_DAYS, DOCUMENT_LABELS, DOCUMENT_TYPES, PARTY_ROLES, PRESENTED_TYPES, type DocumentType, type LcParty, type LcTerms, type PartyRole } from "@/lib/trade/types";

/**
 * v1/ledger-grade part 6: documentary trade finance. OFF unless the deployment sets CLEARLINE_TRADE_FINANCE=1; with
 * it off every service here answers not-found (the pages and routes 404, the menu item is hidden).
 *
 * A trade case links one documentary trade end to end so finance can see whether the documents and the money agree.
 * Clearline NEVER declares a presentation compliant and NEVER triggers a payment: the cross-check lists POSSIBLE
 * discrepancies, and a human document examiner (an Approver who uploaded none of the case's documents) accepts or
 * rejects each one with a reason. Every write is insert-only (a new version), idempotent and audited.
 *
 * Roles: Finance or Payment Operations prepare (case, terms, documents, cross-check, payment links); an Approver
 * examines. Members limited to some entities do not see trade cases (a case belongs to the whole organisation).
 */

export const tradeFinanceEnabled = (): boolean => process.env.CLEARLINE_TRADE_FINANCE === "1";
export const TRADE_HASH_ALGORITHM = "sha256-v1";

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const tenantTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn);
const tenantRead = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, { read: true });

/**
 * v1/email-access: a sample company (data mode 'sample_company', read from the database) shows its fictional trade
 * cases even when the deployment leaves CLEARLINE_TRADE_FINANCE off; every other organisation still needs the flag.
 */
export async function tradeOnFor(ctx: Pick<TenantContext, "userId" | "orgId">): Promise<boolean> {
  if (tradeFinanceEnabled()) return true;
  const [o] = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId)), { read: true });
  return o?.dataMode === "sample_company";
}

/** The module is on (for this organisation), and this member may read it (else: not found, whatever exists). */
export async function requireTrade(ctx: TenantContext, p: Permission = "read") {
  if (!(await tradeOnFor(ctx))) throw new AccessDenied(404, "Not found.");
  if (!can(ctx.role, "read") || ctx.entityScope !== null) throw new AccessDenied(404, "Not found.");
  if (p !== "read" && !can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
}

const Uuid = z.uuid();
const caseIdOf = (id: string) => { const r = Uuid.safeParse(id); if (!r.success) throw new AccessDenied(404, "Not found."); return r.data; };

async function loadCase(tx: Tx, ctx: TenantContext, caseId: string, lock = false) {
  // a case is named by its id, or (for links people type) by its reference
  const byId = Uuid.safeParse(caseId).success;
  if (!byId && !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/.test(caseId)) throw new AccessDenied(404, "Not found.");
  const [c] = await tx.select().from(t.tradeCases).where(and(eq(t.tradeCases.orgId, ctx.orgId), byId ? eq(t.tradeCases.id, caseId) : eq(t.tradeCases.reference, caseId)));
  if (!c) throw new AccessDenied(404, "Not found.");
  // writes to one case are serialised (the app has no UPDATE grant, so no row lock: an advisory lock instead)
  if (lock) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.orgId}|trade_case|${c.id}`}))`);
  return c;
}
const audit = (tx: Tx, ctx: TenantContext, caseId: string, action: string, summary: string, details: Record<string, unknown>) =>
  serverAudit(tx, ctx, action, "trade_case", caseId, summary, { caseId, ...details });

// ------------------------------------------------------------------------------------------------- cases

export const NewTradeCase = z.object({
  reference: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/, "Use letters, digits, dots, dashes, slashes or underscores (at most 64)."),
  title: z.string().trim().min(3).max(200),
}).strict();

export async function createTradeCase(ctx: TenantContext, input: z.input<typeof NewTradeCase>, idempotencyKey: string) {
  await requireTrade(ctx, "trade_prepare");
  const v = NewTradeCase.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_case_create", ...v }, async () => {
    const [dup] = await tx.select({ id: t.tradeCases.id }).from(t.tradeCases).where(and(eq(t.tradeCases.orgId, ctx.orgId), eq(t.tradeCases.reference, v.reference)));
    if (dup) throw new RequestRefused(409, "TRADE_CASE_EXISTS", `A trade case with the reference ${v.reference} already exists.`);
    const [c] = await tx.insert(t.tradeCases).values({ orgId: ctx.orgId, reference: v.reference, title: v.title, createdBy: ctx.userId }).returning();
    await audit(tx, ctx, c.id, "trade_case_created", `Trade case ${v.reference} opened`, { reference: v.reference });
    return { status: 201, body: { id: c.id, reference: c.reference } };
  }));
}

export interface TradeCaseRow { id: string; reference: string; title: string; createdAt: string; lcNumber: string | null; amount: string | null; currency: string | null;
  expiryDate: string | null; documents: number; openFindings: number; findings: number; paid: string | null; exporter: string | null; importer: string | null }

export async function listTradeCases(ctx: TenantContext): Promise<TradeCaseRow[]> {
  await requireTrade(ctx);
  return tenantRead(ctx, async (tx) => {
    const cases = await tx.select().from(t.tradeCases).where(eq(t.tradeCases.orgId, ctx.orgId)).orderBy(desc(t.tradeCases.createdAt));
    const out: TradeCaseRow[] = [];
    for (const c of cases) {
      const d = await readCase(tx, ctx, c);
      out.push({
        id: c.id, reference: c.reference, title: c.title, createdAt: c.createdAt.toISOString(), lcNumber: d.terms?.lcNumber ?? null,
        amount: d.terms ? displayTradeAmount(BigInt(d.terms.amountMinor), d.terms.currency) : null, currency: d.terms?.currency ?? null, expiryDate: d.terms?.expiryDate ?? null,
        documents: d.documents.filter((x) => x.latest && x.type !== "letter_of_credit").length, findings: d.findings.length, openFindings: d.findings.filter((f) => !f.decision).length,
        paid: d.paid?.state ?? null, exporter: d.parties.find((p) => p.role === "exporter")?.name ?? null, importer: d.parties.find((p) => p.role === "importer")?.name ?? null,
      });
    }
    return out;
  });
}

// ------------------------------------------------------------------------------------------------- read one case

type TermsRow = typeof t.tradeLcTerms.$inferSelect;
function termsOf(r: TermsRow): LcTerms {
  return {
    lcNumber: r.lcNumber, issueDate: r.issueDate, currency: r.currency, amountMinor: r.amountMinor.toString(), tolerancePlusPct: r.tolerancePlusPct, toleranceMinusPct: r.toleranceMinusPct,
    expiryDate: r.expiryDate, expiryPlace: r.expiryPlace, latestShipmentDate: r.latestShipmentDate, presentationPeriodDays: r.presentationPeriodDays, portOfLoading: r.portOfLoading,
    portOfDischarge: r.portOfDischarge, goodsDescription: r.goodsDescription, quantity: r.quantity === null ? null : r.quantity.replace(/\.?0+$/, ""), quantityUnit: r.quantityUnit,
    requiredDocuments: r.requiredDocuments as LcTerms["requiredDocuments"], partialShipmentsAllowed: r.partialShipmentsAllowed, transhipmentAllowed: r.transhipmentAllowed,
    insuranceCoverPct: r.insuranceCoverPct, tenor: r.tenor,
  };
}

async function readCase(tx: Tx, ctx: TenantContext, c: typeof t.tradeCases.$inferSelect) {
  const names = await memberNames(tx, ctx.orgId);
  const who = (id: string | null) => (id ? names.get(id) ?? "A former member" : null);
  const where = (x: { orgId: AnyPgColumn; caseId: AnyPgColumn }) => and(eq(x.orgId, ctx.orgId), eq(x.caseId, c.id));
  const partyRows = await tx.select().from(t.tradeParties).where(where(t.tradeParties)).orderBy(asc(t.tradeParties.createdAt));
  const latestParty = new Map<string, typeof partyRows[number]>();
  for (const p of partyRows) latestParty.set(p.role, p);
  const parties = PARTY_ROLES.filter((r) => latestParty.has(r)).map((r) => { const p = latestParty.get(r)!; return { id: p.id, role: r as PartyRole, name: p.name, address: p.address, country: p.country, identifier: p.identifier, source: p.source, by: who(p.createdBy), at: p.createdAt.toISOString() }; });
  const termRows = await tx.select().from(t.tradeLcTerms).where(where(t.tradeLcTerms)).orderBy(desc(t.tradeLcTerms.version));
  const termsRow = termRows[0] ?? null;
  const docRows = await tx.select().from(t.tradeDocuments).where(where(t.tradeDocuments)).orderBy(asc(t.tradeDocuments.docType), desc(t.tradeDocuments.version));
  const latestVersion = new Map<string, number>();
  for (const d of docRows) latestVersion.set(d.docType, Math.max(latestVersion.get(d.docType) ?? 0, d.version));
  const documents = docRows.map((d) => ({
    id: d.id, type: d.docType as DocumentType, label: DOCUMENT_LABELS[d.docType as DocumentType] ?? d.docType, version: d.version, latest: latestVersion.get(d.docType) === d.version,
    fileName: d.originalName, mediaType: d.mediaType, byteSize: d.byteSize, sha256: d.contentSha256, hashAlgorithm: d.hashAlgorithm, encrypted: d.encrypted,
    fields: d.fields, fieldsSource: d.fieldsSource, uploadedBy: who(d.uploadedBy), uploadedById: d.uploadedBy, uploadedAt: d.uploadedAt.toISOString(),
  }));
  const runs = await tx.select().from(t.tradeCheckRuns).where(where(t.tradeCheckRuns)).orderBy(desc(t.tradeCheckRuns.runAt));
  const run = runs[0] ?? null;
  const findingRows = run ? await tx.select().from(t.tradeFindings).where(and(eq(t.tradeFindings.orgId, ctx.orgId), eq(t.tradeFindings.runId, run.id))).orderBy(asc(t.tradeFindings.seq)) : [];
  const decisions = findingRows.length ? await tx.select().from(t.tradeFindingDecisions).where(and(eq(t.tradeFindingDecisions.orgId, ctx.orgId), inArray(t.tradeFindingDecisions.findingId, findingRows.map((f) => f.id)))) : [];
  const decided = new Map(decisions.map((d) => [d.findingId, d]));
  const findings = findingRows.map((f) => {
    const d = decided.get(f.id);
    return { id: f.id, seq: f.seq, code: f.code, severity: f.severity, message: f.message, a: f.sideA, b: f.sideB,
      decision: d ? { decision: d.decision, reason: d.reason, by: who(d.decidedBy), at: d.decidedAt.toISOString() } : null };
  });
  const terms = termsRow ? termsOf(termsRow) : null;
  const payments = await paymentLines(tx, ctx, c.id);
  const paid = terms ? paidStatus(BigInt(terms.amountMinor), terms.currency, terms.tolerancePlusPct, terms.toleranceMinusPct, payments.map((p) => p.line)) : null;
  const uploaders = [...new Set(docRows.map((d) => d.uploadedBy))];
  return {
    case: { id: c.id, reference: c.reference, title: c.title, createdBy: who(c.createdBy), createdAt: c.createdAt.toISOString() },
    parties, terms, termsMeta: termsRow ? { id: termsRow.id, version: termsRow.version, source: termsRow.source, notes: termsRow.notes, by: who(termsRow.createdBy), at: termsRow.createdAt.toISOString(), versions: termRows.length } : null,
    documents, uploaders,
    run: run ? { id: run.id, presentationDate: run.presentationDate, engineVersion: run.engineVersion, inputSha256: run.inputSha256, findingCount: run.findingCount, by: who(run.runBy), at: run.runAt.toISOString(), runs: runs.length } : null,
    // B265: a line in another currency than the credit's is shown as not counted, with paidStatus's own reason (it was shown "Yes")
    findings, payments: payments.map((p) => !terms || !p.view.counted || p.line.currency.toUpperCase() === terms.currency.toUpperCase() ? p.view
      : { ...p.view, counted: false, reason: `In ${p.line.currency}, not the credit's currency ${terms.currency}: not counted.` }), paid,
  };
}

export type TradeCaseDetail = Awaited<ReturnType<typeof readCase>> & { timeline: { at: string; who: string | null; action: string; summary: string }[] };

export async function tradeCaseDetail(ctx: TenantContext, caseId: string): Promise<TradeCaseDetail> {
  await requireTrade(ctx);
  return tenantRead(ctx, async (tx) => {
    const c = await loadCase(tx, ctx, caseId);
    const d = await readCase(tx, ctx, c);
    const names = await memberNames(tx, ctx.orgId);
    const events = await tx.select().from(t.auditEvents).where(and(eq(t.auditEvents.orgId, ctx.orgId), eq(t.auditEvents.entityType, "trade_case"), eq(t.auditEvents.entityId, c.id))).orderBy(desc(t.auditEvents.seq)).limit(200);
    return { ...d, timeline: events.map((e) => ({ at: e.at.toISOString(), who: e.actorUserId ? names.get(e.actorUserId) ?? "A former member" : null, action: e.action, summary: e.summary })) };
  });
}

// ------------------------------------------------------------------------------------------------- parties

export const PartyInput = z.object({
  role: z.enum(PARTY_ROLES), name: z.string().trim().min(1).max(200), address: z.string().trim().max(500).optional(),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "A two-letter country code.").optional().or(z.literal("").transform(() => undefined)),
  identifier: z.string().trim().max(64).optional(),
}).strict();

export async function addTradeParty(ctx: TenantContext, caseId: string, input: z.input<typeof PartyInput>, idempotencyKey: string) {
  await requireTrade(ctx, "trade_prepare");
  const v = PartyInput.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_party_add", caseId, ...v }, async () => {
    const c = await loadCase(tx, ctx, caseId, true);
    const [p] = await tx.insert(t.tradeParties).values({ orgId: ctx.orgId, caseId: c.id, role: v.role, name: v.name, address: v.address || null, country: v.country ?? null, identifier: v.identifier || null, source: "manual", createdBy: ctx.userId }).returning({ id: t.tradeParties.id });
    await audit(tx, ctx, c.id, "trade_party_recorded", `Party recorded: ${v.role.replace(/_/g, " ")} ${v.name}`, { partyId: p.id, role: v.role });
    return { status: 201, body: { id: p.id } };
  }));
}

// ------------------------------------------------------------------------------------------------- terms

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A date (yyyy-mm-dd).").refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "Not a real date.");
const optText = (max: number) => z.string().trim().max(max).optional().transform((s) => (s ? s : null));
export const ManualTerms = z.object({
  lcNumber: optText(64), issueDate: isoDate.optional().or(z.literal("").transform(() => undefined)),
  currency: z.string().trim().toUpperCase().refine(isTradeCurrency, "A supported currency code (e.g. USD)."),
  amount: z.string().trim().min(1).max(32),
  tolerancePlusPct: z.coerce.number().int().min(0).max(99).default(0), toleranceMinusPct: z.coerce.number().int().min(0).max(99).default(0),
  expiryDate: isoDate, expiryPlace: optText(120), latestShipmentDate: isoDate.optional().or(z.literal("").transform(() => undefined)),
  presentationPeriodDays: z.coerce.number().int().min(1).max(365).default(DEFAULT_PRESENTATION_DAYS),
  portOfLoading: optText(120), portOfDischarge: optText(120), goodsDescription: optText(4000),
  quantity: optText(32), quantityUnit: optText(16),
  requiredDocuments: z.array(z.enum(PRESENTED_TYPES as unknown as [DocumentType, ...DocumentType[]])).max(10).default([]),
  partialShipmentsAllowed: z.boolean().nullable().default(null), transhipmentAllowed: z.boolean().nullable().default(null),
  insuranceCoverPct: z.coerce.number().int().min(100).max(200).default(DEFAULT_INSURANCE_COVER_PCT), tenor: optText(120),
}).strict();

async function insertTerms(tx: Tx, ctx: TenantContext, caseId: string, terms: LcTerms, source: "manual" | "mt700", documentId: string | null, notes: string[]) {
  const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${t.tradeLcTerms.version}), 0)::int` }).from(t.tradeLcTerms).where(and(eq(t.tradeLcTerms.orgId, ctx.orgId), eq(t.tradeLcTerms.caseId, caseId)));
  const [r] = await tx.insert(t.tradeLcTerms).values({
    orgId: ctx.orgId, caseId, version: n + 1, source, documentId, lcNumber: terms.lcNumber, issueDate: terms.issueDate, currency: terms.currency, amountMinor: BigInt(terms.amountMinor),
    tolerancePlusPct: terms.tolerancePlusPct, toleranceMinusPct: terms.toleranceMinusPct, expiryDate: terms.expiryDate, expiryPlace: terms.expiryPlace, latestShipmentDate: terms.latestShipmentDate,
    presentationPeriodDays: terms.presentationPeriodDays, portOfLoading: terms.portOfLoading, portOfDischarge: terms.portOfDischarge, goodsDescription: terms.goodsDescription,
    quantity: terms.quantity, quantityUnit: terms.quantityUnit, requiredDocuments: terms.requiredDocuments, partialShipmentsAllowed: terms.partialShipmentsAllowed,
    transhipmentAllowed: terms.transhipmentAllowed, insuranceCoverPct: terms.insuranceCoverPct, tenor: terms.tenor, notes, createdBy: ctx.userId,
  }).returning({ id: t.tradeLcTerms.id, version: t.tradeLcTerms.version });
  return r;
}

export async function saveManualTerms(ctx: TenantContext, caseId: string, input: z.input<typeof ManualTerms>, idempotencyKey: string) {
  await requireTrade(ctx, "trade_prepare");
  const v = ManualTerms.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  let amountMinor: bigint;
  try { amountMinor = parseTradeAmount(v.amount, v.currency); } catch (e) { throw new RequestRefused(422, "TRADE_AMOUNT_INVALID", (e as TradeMoneyError).message); }
  if (amountMinor <= 0n) throw new RequestRefused(422, "TRADE_AMOUNT_INVALID", "The credit amount must be more than zero.");
  if (v.quantity !== null && parseQuantity(v.quantity) === null) throw new RequestRefused(422, "TRADE_QUANTITY_INVALID", "The quantity must be a number (up to 6 decimals).");
  const notes: string[] = [];
  if (!input.presentationPeriodDays) notes.push(`No presentation period entered: ${DEFAULT_PRESENTATION_DAYS} calendar days after shipment and before expiry (UCP 600 article 14(c)).`);
  const terms: LcTerms = {
    lcNumber: v.lcNumber, issueDate: v.issueDate ?? null, currency: v.currency, amountMinor: amountMinor.toString(), tolerancePlusPct: v.tolerancePlusPct, toleranceMinusPct: v.toleranceMinusPct,
    expiryDate: v.expiryDate, expiryPlace: v.expiryPlace, latestShipmentDate: v.latestShipmentDate ?? null, presentationPeriodDays: v.presentationPeriodDays,
    portOfLoading: v.portOfLoading, portOfDischarge: v.portOfDischarge, goodsDescription: v.goodsDescription, quantity: v.quantity?.replace(/,/g, "") ?? null, quantityUnit: v.quantityUnit?.toUpperCase() ?? null,
    requiredDocuments: v.requiredDocuments.map((d) => ({ type: d, text: DOCUMENT_LABELS[d] })), partialShipmentsAllowed: v.partialShipmentsAllowed, transhipmentAllowed: v.transhipmentAllowed,
    insuranceCoverPct: v.insuranceCoverPct, tenor: v.tenor,
  };
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_terms_manual", caseId, ...v }, async () => {
    const c = await loadCase(tx, ctx, caseId, true);
    const r = await insertTerms(tx, ctx, c.id, terms, "manual", null, notes);
    await audit(tx, ctx, c.id, "trade_terms_recorded", `Credit terms version ${r.version} entered by hand (${displayTradeAmount(amountMinor, v.currency)}, expiry ${v.expiryDate})`, { termsId: r.id, version: r.version, source: "manual" });
    return { status: 201, body: { id: r.id, version: r.version } };
  }));
}

// ------------------------------------------------------------------------------------------------- documents (and the MT700 file)

async function storeDocument(tx: Tx, ctx: TenantContext, storage: UploadStorage, caseId: string, docType: DocumentType, file: { fileName: string; bytes: Uint8Array; mediaType: string; sha: string },
  fields: Record<string, string>, fieldsSource: "file" | "entered" | "mt700", written: { key?: string }) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.orgId}|trade|${caseId}|${docType}`}))`);
  const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${t.tradeDocuments.version}), 0)::int` }).from(t.tradeDocuments)
    .where(and(eq(t.tradeDocuments.orgId, ctx.orgId), eq(t.tradeDocuments.caseId, caseId), eq(t.tradeDocuments.docType, docType)));
  const [same] = await tx.select({ version: t.tradeDocuments.version }).from(t.tradeDocuments).where(and(eq(t.tradeDocuments.orgId, ctx.orgId), eq(t.tradeDocuments.caseId, caseId),
    eq(t.tradeDocuments.docType, docType), eq(t.tradeDocuments.version, n), eq(t.tradeDocuments.contentSha256, file.sha)));
  if (same && canonical(fields) === canonical((await tx.select({ f: t.tradeDocuments.fields }).from(t.tradeDocuments).where(and(eq(t.tradeDocuments.orgId, ctx.orgId), eq(t.tradeDocuments.caseId, caseId), eq(t.tradeDocuments.docType, docType), eq(t.tradeDocuments.version, n))))[0].f)) {
    throw new RequestRefused(409, "TRADE_DOCUMENT_UNCHANGED", `This is the same file with the same key fields as version ${n} of the ${DOCUMENT_LABELS[docType].toLowerCase()}. Nothing was stored again.`);
  }
  const stored = await storage.put(ctx.orgId, file.bytes).catch((e) => {
    if (e instanceof StorageRefused) throw new RequestRefused(409, "STORAGE_REFUSED", e.message);
    throw e;
  });
  written.key = stored.storageKey;
  const [d] = await tx.insert(t.tradeDocuments).values({
    orgId: ctx.orgId, caseId, docType, version: n + 1, originalName: sanitiseFileName(file.fileName), mediaType: file.mediaType, byteSize: file.bytes.byteLength,
    contentSha256: file.sha, hashAlgorithm: TRADE_HASH_ALGORITHM, storageKey: stored.storageKey, encrypted: stored.encrypted, fields, fieldsSource, uploadedBy: ctx.userId,
  }).returning({ id: t.tradeDocuments.id, version: t.tradeDocuments.version });
  // the audit row carries the file hash (algorithm id included), so the hash-chained audit log covers each version
  await audit(tx, ctx, caseId, "trade_document_stored", `${DOCUMENT_LABELS[docType]} version ${d.version} stored (${file.bytes.byteLength} bytes${stored.encrypted ? ", encrypted" : ""}; ${TRADE_HASH_ALGORITHM} ${file.sha.slice(0, 12)}…)`,
    { documentId: d.id, docType, version: d.version, byteSize: file.bytes.byteLength, contentSha256: file.sha, hashAlgorithm: TRADE_HASH_ALGORITHM, fieldsSource });
  return d;
}

async function discard(ctx: TenantContext, storage: UploadStorage, key: string | undefined) {
  if (!key) return;
  try {
    const [row] = await tenantRead(ctx, (tx) => tx.select({ id: t.tradeDocuments.id }).from(t.tradeDocuments).where(and(eq(t.tradeDocuments.orgId, ctx.orgId), eq(t.tradeDocuments.storageKey, key))));
    if (!row) await storage.delete(ctx.orgId, key);
  } catch { console.error(JSON.stringify({ event: "trade_file_left_for_sweep", orgId: ctx.orgId, storageKey: key })); }
}

function checkFile(bytes: Uint8Array) {
  if (bytes.byteLength === 0) throw new RequestRefused(422, "FILE_EMPTY", "The file is empty.");
  if (bytes.byteLength > TRADE_MAX_FILE_BYTES) throw new RequestRefused(422, "FILE_TOO_LARGE", "The file is larger than 10 MB, the largest trade document Clearline keeps.");
  const media = sniffTradeFile(bytes);
  if (!media) throw new RequestRefused(422, "FILE_TYPE_NOT_ALLOWED", "Trade documents are accepted as PDF, PNG, JPEG, JSON or plain text.");
  return media;
}

export const DocumentUpload = z.object({ docType: z.enum(PRESENTED_TYPES as unknown as [DocumentType, ...DocumentType[]]), fields: z.record(z.string(), z.string().max(2000)).default({}) });

export async function uploadTradeDocument(ctx: TenantContext, caseId: string, input: { docType: string; fields?: Record<string, string>; fileName: string; bytes: Uint8Array }, idempotencyKey: string,
  storage: UploadStorage = uploadStorage({ tenant: ctx })) {
  await requireTrade(ctx, "trade_prepare");
  const v = DocumentUpload.parse({ docType: input.docType, fields: input.fields ?? {} });
  const key = IdempotencyKey.parse(idempotencyKey);
  const mediaType = checkFile(input.bytes);
  let fields: Record<string, string>, source: "file" | "entered";
  try {
    const fromFile = mediaType === "application/json" ? structuredFields(input.bytes, v.docType) : null;
    const entered = Object.fromEntries(Object.entries(v.fields).filter(([, x]) => x.trim() !== ""));
    if (fromFile && Object.keys(entered).length) throw new TradeDocumentError("This file carries its own key fields; leave the fields empty, or upload the document itself (PDF) with the fields.");
    fields = fromFile ?? cleanFields(v.docType, entered);
    source = fromFile ? "file" : "entered";
  } catch (e) {
    if (e instanceof TradeDocumentError) throw new RequestRefused(422, "TRADE_DOCUMENT_FIELDS", e.message);
    throw e;
  }
  const sha = sha256(input.bytes);
  const written: { key?: string } = {};
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_document_upload", caseId, docType: v.docType, sha, fields }, async () => {
    const c = await loadCase(tx, ctx, caseId, true);
    const d = await storeDocument(tx, ctx, storage, c.id, v.docType, { fileName: input.fileName, bytes: input.bytes, mediaType, sha }, fields, source, written);
    return { status: 201, body: { id: d.id, version: d.version, sha256: sha, hashAlgorithm: TRADE_HASH_ALGORITHM } };
  })).catch(async (e) => { await discard(ctx, storage, written.key); throw e; });
}

/** An MT700 text file: parsed (refused with every problem listed, nothing stored, when it cannot be read), then kept as the credit's document, its terms and parties. */
export async function importMt700(ctx: TenantContext, caseId: string, input: { fileName: string; bytes: Uint8Array }, idempotencyKey: string, storage: UploadStorage = uploadStorage({ tenant: ctx })) {
  await requireTrade(ctx, "trade_prepare");
  const key = IdempotencyKey.parse(idempotencyKey);
  if (input.bytes.byteLength === 0) throw new RequestRefused(422, "FILE_EMPTY", "The file is empty.");
  const parsed = parseMt700(input.bytes);
  if (!parsed.ok || !parsed.terms) throw new RequestRefused(422, "MT700_INVALID", `The MT700 could not be used: ${parsed.errors.join(" ")} Nothing was stored.`, parsed.errors);
  const terms = parsed.terms;
  const sha = sha256(input.bytes);
  const written: { key?: string } = {};
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_mt700_import", caseId, sha }, async () => {
    const c = await loadCase(tx, ctx, caseId, true);
    const d = await storeDocument(tx, ctx, storage, c.id, "letter_of_credit", { fileName: input.fileName, bytes: input.bytes, mediaType: "text/plain", sha }, terms.lcNumber ? { lcNumber: terms.lcNumber } : {}, "mt700", written);
    const r = await insertTerms(tx, ctx, c.id, terms, "mt700", d.id, parsed.notes);
    for (const p of parsed.parties as LcParty[]) {
      if (!p.name) continue;
      await tx.insert(t.tradeParties).values({ orgId: ctx.orgId, caseId: c.id, role: p.role, name: p.name.slice(0, 200), address: p.address?.slice(0, 500) ?? null, country: p.country ?? null, identifier: p.identifier?.slice(0, 64) ?? null, source: "mt700", createdBy: ctx.userId });
    }
    await audit(tx, ctx, c.id, "trade_terms_recorded", `Credit terms version ${r.version} read from MT700 ${terms.lcNumber ?? ""} (${displayTradeAmount(BigInt(terms.amountMinor), terms.currency)}, expiry ${terms.expiryDate}); ${parsed.parties.length} parties`,
      { termsId: r.id, version: r.version, source: "mt700", documentId: d.id, contentSha256: sha, hashAlgorithm: TRADE_HASH_ALGORITHM, notes: parsed.notes.length });
    return { status: 201, body: { termsId: r.id, version: r.version, documentId: d.id, notes: parsed.notes, parties: parsed.parties.length } };
  })).catch(async (e) => { await discard(ctx, storage, written.key); throw e; });
}

/** One stored version's bytes, checked against its recorded hash before they are handed out. */
export async function tradeDocumentFile(ctx: TenantContext, documentId: string, storage: UploadStorage = uploadStorage({ tenant: ctx })) {
  await requireTrade(ctx);
  const id = caseIdOf(documentId);
  return tenantTx(ctx, async (tx) => {
    const [d] = await tx.select().from(t.tradeDocuments).where(and(eq(t.tradeDocuments.orgId, ctx.orgId), eq(t.tradeDocuments.id, id)));
    if (!d) throw new AccessDenied(404, "Not found.");
    const bytes = await storage.get(ctx.orgId, d.storageKey);
    if (sha256(bytes) !== d.contentSha256) throw new RequestRefused(409, "TRADE_DOCUMENT_HASH_MISMATCH", "The stored file does not match its recorded hash; it is not handed out.");
    await audit(tx, ctx, d.caseId, "trade_document_downloaded", `${DOCUMENT_LABELS[d.docType as DocumentType]} version ${d.version} downloaded`, { documentId: d.id, contentSha256: d.contentSha256 });
    return { bytes, fileName: d.originalName, mediaType: d.mediaType, sha256: d.contentSha256 };
  });
}

// ------------------------------------------------------------------------------------------------- the cross-check

export const RunCheck = z.object({ presentationDate: isoDate.nullable().default(null) }).strict();

export async function runTradeCrossCheck(ctx: TenantContext, caseId: string, input: z.input<typeof RunCheck>, idempotencyKey: string) {
  await requireTrade(ctx, "trade_prepare");
  const v = RunCheck.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_cross_check", caseId, ...v }, async () => {
    const c = await loadCase(tx, ctx, caseId, true);
    const d = await readCase(tx, ctx, c);
    if (!d.terms || !d.termsMeta) throw new RequestRefused(409, "TRADE_NO_TERMS", "Enter the credit's terms (or import its MT700) before running the cross-check.");
    const docs = d.documents.filter((x) => x.latest && x.type !== "letter_of_credit");
    if (!docs.length) throw new RequestRefused(409, "TRADE_NO_DOCUMENTS", "Upload the presented documents before running the cross-check.");
    const input = { terms: d.terms, documents: docs.map((x) => ({ id: x.id, type: x.type, version: x.version, fields: x.fields })), presentationDate: v.presentationDate,
      applicant: d.parties.find((p) => p.role === "importer")?.name ?? null, beneficiary: d.parties.find((p) => p.role === "exporter")?.name ?? null };
    const inputSha256 = sha256(canonical({ engine: CROSS_CHECK_VERSION, termsId: d.termsMeta.id, ...input }));
    const [prev] = await tx.select().from(t.tradeCheckRuns).where(and(eq(t.tradeCheckRuns.orgId, ctx.orgId), eq(t.tradeCheckRuns.caseId, c.id), eq(t.tradeCheckRuns.inputSha256, inputSha256)));
    if (prev) return { status: 200, body: { runId: prev.id, findings: prev.findingCount, changed: false, inputSha256 } };
    const findings = crossCheck(input);
    const [run] = await tx.insert(t.tradeCheckRuns).values({ orgId: ctx.orgId, caseId: c.id, termsId: d.termsMeta.id, presentationDate: v.presentationDate, documentIds: docs.map((x) => x.id),
      engineVersion: CROSS_CHECK_VERSION, inputSha256, findingCount: findings.length, runBy: ctx.userId }).returning({ id: t.tradeCheckRuns.id });
    if (findings.length) await tx.insert(t.tradeFindings).values(findings.map((f, i) => ({ orgId: ctx.orgId, caseId: c.id, runId: run.id, seq: i + 1, code: f.code, severity: f.severity, message: f.message.slice(0, 1000), sideA: f.a, sideB: f.b })));
    await audit(tx, ctx, c.id, "trade_cross_check_run", `Cross-check run: ${findings.length} possible discrepanc${findings.length === 1 ? "y" : "ies"} for an examiner (not a compliance decision)`,
      { runId: run.id, findings: findings.length, codes: findings.map((f) => f.code), inputSha256, engineVersion: CROSS_CHECK_VERSION, presentationDate: v.presentationDate });
    return { status: 201, body: { runId: run.id, findings: findings.length, changed: true, inputSha256 } };
  }));
}

// ------------------------------------------------------------------------------------------------- the examiner's decision

export const FindingDecision = z.object({ decision: z.enum(["accept", "reject"]), reason: z.string().trim().min(3).max(1000) }).strict();

export async function decideTradeFinding(ctx: TenantContext, findingId: string, input: z.input<typeof FindingDecision>, idempotencyKey: string) {
  await requireTrade(ctx, "trade_examine");
  const v = FindingDecision.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  const id = caseIdOf(findingId);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_finding_decide", findingId: id, ...v }, async () => {
    const [f] = await tx.select().from(t.tradeFindings).where(and(eq(t.tradeFindings.orgId, ctx.orgId), eq(t.tradeFindings.id, id)));
    if (!f) throw new AccessDenied(404, "Not found.");
    await loadCase(tx, ctx, f.caseId, true);
    const [done] = await tx.select({ d: t.tradeFindingDecisions.decision }).from(t.tradeFindingDecisions).where(and(eq(t.tradeFindingDecisions.orgId, ctx.orgId), eq(t.tradeFindingDecisions.findingId, f.id)));
    if (done) throw new RequestRefused(409, "TRADE_FINDING_DECIDED", `This finding was already ${done.d === "accept" ? "accepted" : "rejected"}; a decision is final.`);
    const [mine] = await tx.select({ id: t.tradeDocuments.id }).from(t.tradeDocuments).where(and(eq(t.tradeDocuments.orgId, ctx.orgId), eq(t.tradeDocuments.caseId, f.caseId), eq(t.tradeDocuments.uploadedBy, ctx.userId))).limit(1);
    if (mine) throw new RequestRefused(403, "TRADE_EXAMINER_UPLOADED", "You uploaded documents of this case, so another Approver examines its findings.");
    const [r] = await tx.insert(t.tradeFindingDecisions).values({ orgId: ctx.orgId, caseId: f.caseId, findingId: f.id, decision: v.decision, reason: v.reason, decidedBy: ctx.userId }).returning({ id: t.tradeFindingDecisions.id });
    await audit(tx, ctx, f.caseId, v.decision === "accept" ? "trade_finding_accepted" : "trade_finding_rejected",
      `${v.decision === "accept" ? "Accepted" : "Rejected"} possible discrepancy ${f.code} (#${f.seq}): ${v.reason.slice(0, 160)}`, { findingId: f.id, runId: f.runId, code: f.code, decision: v.decision, decisionId: r.id });
    return { status: 201, body: { id: r.id, decision: v.decision } };
  }));
}

// ------------------------------------------------------------------------------------------------- payments

export const PaymentLink = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("payment"), orderId: z.string().trim().min(1).max(64), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ kind: z.literal("bank_line"), bankLineId: z.string().trim().min(1).max(128), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ kind: z.literal("chain_transfer"), network: z.string().trim().min(1).max(32), txHash: z.string().trim().min(8).max(128), logIndex: z.coerce.number().int().min(0).max(100000), note: z.string().trim().max(500).optional() }).strict(),
]);

export async function linkTradePayment(ctx: TenantContext, caseId: string, input: z.input<typeof PaymentLink>, idempotencyKey: string) {
  await requireTrade(ctx, "trade_prepare");
  const v = PaymentLink.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "trade_payment_link", caseId, ...v }, async () => {
    const c = await loadCase(tx, ctx, caseId, true);
    const missing = () => { throw new RequestRefused(422, "TRADE_PAYMENT_NOT_FOUND", "No such record in this organisation."); };
    let ref: string;
    if (v.kind === "payment") {
      const [i] = await tx.select({ id: t.invoices.orderId }).from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, v.orderId)));
      if (!i) missing();
      ref = `payment ${v.orderId}`;
    } else if (v.kind === "bank_line") {
      const [b] = await tx.select({ id: t.bankLines.lineId }).from(t.bankLines).where(and(eq(t.bankLines.orgId, ctx.orgId), eq(t.bankLines.lineId, v.bankLineId)));
      if (!b) missing();
      ref = `bank line ${v.bankLineId}`;
    } else {
      const [x] = await tx.select({ h: t.chainTransfers.txHash }).from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.network, v.network), eq(t.chainTransfers.txHash, v.txHash), eq(t.chainTransfers.logIndex, v.logIndex)));
      if (!x) missing();
      ref = `transfer ${v.txHash.slice(0, 12)}… #${v.logIndex}`;
    }
    const [r] = await tx.insert(t.tradeCasePayments).values({ orgId: ctx.orgId, caseId: c.id, kind: v.kind, orderId: v.kind === "payment" ? v.orderId : null, bankLineId: v.kind === "bank_line" ? v.bankLineId : null,
      chainNetwork: v.kind === "chain_transfer" ? v.network : null, chainTxHash: v.kind === "chain_transfer" ? v.txHash : null, chainLogIndex: v.kind === "chain_transfer" ? v.logIndex : null,
      note: v.note || null, linkedBy: ctx.userId }).onConflictDoNothing().returning({ id: t.tradeCasePayments.id });
    if (!r) throw new RequestRefused(409, "TRADE_PAYMENT_LINKED", "This record is already linked to the case.");
    await audit(tx, ctx, c.id, "trade_payment_linked", `Linked ${ref} (Clearline does not move money; this only records which payment belongs to the trade)`, { linkId: r.id, kind: v.kind });
    return { status: 201, body: { id: r.id } };
  }));
}

/** The linked records with what each shows, and whether it counts toward the credit amount (see src/lib/trade/paid.ts). */
async function paymentLines(tx: Tx, ctx: TenantContext, caseId: string) {
  const links = await tx.select().from(t.tradeCasePayments).where(and(eq(t.tradeCasePayments.orgId, ctx.orgId), eq(t.tradeCasePayments.caseId, caseId))).orderBy(asc(t.tradeCasePayments.linkedAt));
  const out: { line: PaidLine; view: { id: string; kind: string; ref: string; href: string | null; amount: string; evidence: string; counted: boolean; reason: string | null; linkedAt: string; note: string | null } }[] = [];
  for (const l of links) {
    let line: PaidLine, href: string | null = null, evidence = "", amount = "";
    if (l.kind === "bank_line") {
      const [b] = await tx.select().from(t.bankLines).where(and(eq(t.bankLines.orgId, ctx.orgId), eq(t.bankLines.lineId, l.bankLineId!)));
      const credit = b && b.amountMinor > 0n;
      line = { ref: l.bankLineId!, currency: b?.currency ?? "", amountMinor: b ? b.amountMinor : null, countable: !!credit, reason: !b ? "The bank line is no longer held." : !credit ? "A debit, not a receipt: not counted." : null };
      evidence = b ? (b.source === "file_import" || b.source === "csv_import" ? "Imported bank statement (not bank-authenticated)" : b.source === "seed_fictional" ? "Fictional seed line" : "Bank feed") : "";
      amount = b && isTradeCurrency(b.currency) ? displayTradeAmount(b.amountMinor, b.currency) : b ? `${b.amountMinor} (minor units) ${b.currency}` : "—";
    } else if (l.kind === "payment") {
      const [i] = await tx.select().from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, l.orderId!)));
      const [m] = await tx.select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, ctx.orgId), eq(t.matchRecords.orderId, l.orderId!)));
      const credited = m ? (m.ledger as { creditedMinor?: number | string }).creditedMinor : undefined;
      const ok = !!m && (m.decision === "matched" || m.decision === "matched_with_difference") && credited !== undefined;
      const minor = ok ? BigInt(String(credited)) : null;
      line = { ref: l.orderId!, currency: i?.currency ?? "", amountMinor: minor, countable: ok, reason: !m ? "Not reconciled yet: nothing credited is counted." : !ok ? `Reconciliation result: ${m.decision.replace(/_/g, " ")}; not counted until it is matched.` : null };
      href = `/control/merchant/payments/${encodeURIComponent(l.orderId!)}`;
      evidence = m ? `Reconciled payment (${m.decision.replace(/_/g, " ")}${m.settled ? ", settled" : ""})` : "Payment (not reconciled)";
      amount = minor !== null && i && isTradeCurrency(i.currency) ? `${displayTradeAmount(minor, i.currency)} credited` : "—";
    } else {
      const [x] = await tx.select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.network, l.chainNetwork!), eq(t.chainTransfers.txHash, l.chainTxHash!), eq(t.chainTransfers.logIndex, l.chainLogIndex!))).limit(1);
      const [tok] = x ? await tx.select().from(t.tokenConfig).where(and(eq(t.tokenConfig.network, x.network), eq(t.tokenConfig.contract, x.tokenContract))) : [];
      const symbol = tok?.symbol ?? x?.claimedSymbol ?? "token";
      line = { ref: `${l.chainNetwork}:${l.chainTxHash}#${l.chainLogIndex}`, currency: symbol, amountMinor: null, countable: false,
        reason: "A stablecoin transfer is shown in token units and is not counted at an assumed rate; link the reconciled payment it belongs to, which carries its value in the invoice currency." };
      evidence = x ? `Stablecoin transfer (${x.finalised ? "final" : `${x.confirmations} confirmations, not final`}; ${x.source.replace(/_/g, " ")})` : "Transfer no longer held";
      amount = x ? `${formatBase(String(x.amountBaseUnits), x.decimals)} ${symbol}` : "—";
    }
    out.push({ line, view: { id: l.id, kind: l.kind, ref: line.ref, href, amount, evidence, counted: line.countable, reason: line.reason, linkedAt: l.linkedAt.toISOString(), note: l.note } });
  }
  return out;
}

function formatBase(units: string, decimals: number): string {
  const s = units.padStart(decimals + 1, "0");
  return decimals ? `${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals)}` : s;
}

export { DOCUMENT_TYPES };
