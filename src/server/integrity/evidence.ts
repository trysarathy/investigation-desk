import "server-only";
import { and, asc, eq } from "drizzle-orm";
import * as t from "../db/schema";
import { can } from "../authz";
import { serverAudit } from "../control";
import { packData, renderPack, type PackScope } from "../merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "../tenant";
import { packIntegrity, sealPack } from "./pack";
import { isSampleOrg, SAMPLE_NOT_SIGNED, SAMPLE_NOT_SIGNED_REASON, sampleIntegrity } from "./sample";

/**
 * ledger-grade part 4: the evidence pack (one payment, or an entity's month) as a SIGNED pack: the JSON, CSV and PDF
 * renderings of the same evidence, integrity.json (an inclusion proof for every audit event in the pack's audit trail,
 * and for a month every imported file of the entity, against signed daily roots) and signature.json. Finance, an
 * Approver or an Admin (merchant_export), as every evidence pack; audited like them (ids, counts, SHA-256 only).
 */
export async function signedEvidencePack(ctx: TenantContext, scope: PackScope) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const p = await packData(tx, ctx, scope);
    const ups = scope.kind === "month" ? await tx.select({ id: t.uploads.id }).from(t.uploads)
      .where(and(eq(t.uploads.orgId, ctx.orgId), eq(t.uploads.entityId, scope.entityId), eq(t.uploads.status, "normalised"))).orderBy(asc(t.uploads.createdAt)) : [];
    // v1/email-access: a sample company's pack is unsigned, without daily roots (fictional data is never signed)
    const sample = await isSampleOrg(tx, ctx.orgId);
    const integ = sample ? sampleIntegrity(ctx.orgId) : await packIntegrity(tx, ctx.orgId, { auditSeqs: p.auditTrail.map((a) => a.seq), uploadIds: ups.map((u) => u.id) });
    const files = [
      { name: "evidence-pack.json", data: await renderPack(p, "json") },
      { name: "evidence-pack.csv", data: await renderPack(p, "csv") },
      { name: "evidence-pack.pdf", data: await renderPack(p, "pdf") },
    ];
    const id = scope.kind === "payment" ? scope.orderId : `${scope.entityId}-${scope.month}`;
    const generatedAt = new Date().toISOString();
    const sealed = sealPack(files, { type: "clearline.evidence-pack", label: p.label, organisation: ctx.orgName, organisationId: ctx.orgId, scope, generatedAt, note: p.note }, integ, generatedAt.slice(0, 10),
      sample ? { unsignedReason: SAMPLE_NOT_SIGNED_REASON } : {});
    await serverAudit(tx, ctx, "merchant_evidence_pack_exported", scope.kind === "payment" ? "payment" : "merchant_entity", scope.kind === "payment" ? scope.orderId : scope.entityId,
      `Signed evidence pack exported (${id}, ${integ.records.length} record(s) with inclusion proofs, ${sealed.signed ? `signed ${sealed.keyId}` : sample ? SAMPLE_NOT_SIGNED : "UNSIGNED"}, sha256 ${sealed.sha256.slice(0, 12)}…)`,
      { sha256: sealed.sha256, format: "signed", scope, signed: sealed.signed, keyId: sealed.keyId, records: integ.records.length, roots: integ.roots.length });
    return { body: sealed.body, sha256: sealed.sha256, signed: sealed.signed, fileName: `clearline-evidence-${ctx.orgSlug}-${id.replace(/[^A-Za-z0-9_-]/g, "")}-${sample ? "unsigned" : "signed"}.zip`, contentType: "application/zip" };
  });
}
