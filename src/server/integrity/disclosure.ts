import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { DISCLOSURE_ALG } from "@/lib/clearline/integrity/algorithms";
import { canonicalJson } from "@/lib/clearline/integrity/canonical-json";
import { disclosureCommitment } from "@/lib/clearline/integrity/statements";
import type { RecordProof } from "@/lib/clearline/integrity/verify";
import * as t from "../db/schema";
import { can } from "../authz";
import { serverAudit } from "../control";
import { packData } from "../merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "../tenant";
import { ensureDailyRoot, utcDay } from "./roots";
import { isSampleOrg, SAMPLE_NOT_SIGNED } from "./sample";
import { RequestRefused } from "../errors";

/**
 * ledger-grade part 5: prove one payment without revealing anything else (hash-based selective disclosure; NOT a
 * zero-knowledge proof: docs/SELECTIVE_DISCLOSURE.md).
 *
 * The disclosed record is the payment and its match summary only (no other customer, payment or audit event). A fresh
 * 32-byte random salt is drawn for it and kept in record_disclosures, inside the organisation only (forced RLS). The
 * commitment SHA-256(…, salt, canonical record) becomes a "disclosure" leaf of today's daily Merkle root, which is
 * signed. The proof file carries the record, its salt, the commitment, the inclusion proof and the signed root: a
 * recipient learns the record and that Clearline committed to it on that day, and nothing about the other leaves
 * (each is a hash; the audit and file leaves carry no salt but reveal only hashes of other records).
 */

export async function disclosedPaymentRecord(ctx: TenantContext, tx: Parameters<Parameters<typeof withTenant>[1]>[0], orderId: string) {
  const p = await packData(tx, ctx, { kind: "payment", orderId });
  const pay = p.payments[0];
  if (!pay) throw new AccessDenied(404, "Not found.");
  return {
    kind: "payment", orderId: pay.orderId, entityId: p.entity.id, organisation: ctx.orgName,
    invoice: { amountMinor: pay.ledger.invoice.amountMinor === null ? null : String(pay.ledger.invoice.amountMinor), currency: pay.ledger.invoice.currency },
    match: {
      decision: pay.decision, decidingStep: pay.decidingStep, ruleId: pay.ruleId, engineVersion: pay.engineVersion, inputSha256: pay.inputSha256,
      bankEvidence: pay.bankEvidence, bankEvidenceLabel: pay.bankEvidenceLabel, settled: pay.settled, settlementVerified: pay.bank.settlementVerified,
      creditedMinor: String(pay.ledger.creditedMinor), openBalanceMinor: pay.ledger.openBalanceMinor === null ? null : String(pay.ledger.openBalanceMinor),
      differences: p.differences.map((d) => ({ type: d.type, amountMinor: d.amountMinor === null ? null : String(d.amountMinor), currency: d.currency, ruleId: d.ruleId })),
      chainTransfers: p.chainProof.map((c) => ({ network: c.network, txHash: c.txHash, logIndex: c.logIndex, amountBaseUnits: String(c.amountBaseUnits), decimals: c.decimals, tokenContract: c.tokenContract, finalised: c.finalised })),
      providerRecords: p.providerRecords.map((r) => ({ providerPaymentId: r.providerPaymentId, statusClaim: r.statusClaim, note: "a claim, not proof" })),
    },
    note: "Provider statuses are claims, not proof. Clearline does not move money.",
  };
}

/** A new proof for one payment (a new salt each time). Finance, an Approver or an Admin (merchant_export). Audited. */
export async function paymentProof(ctx: TenantContext, orderId: string, now = new Date()): Promise<{ proof: RecordProof; fileName: string }> {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    // v1/email-access: a sample company has no daily roots, so it has no shareable proofs either
    if (await isSampleOrg(tx, ctx.orgId)) throw new RequestRefused(409, "SAMPLE_COMPANY", `${SAMPLE_NOT_SIGNED}: a sample company has no daily roots, so it makes no shareable proofs.`);
    const record = await disclosedPaymentRecord(ctx, tx, orderId);
    const text = canonicalJson(record);
    const salt = randomBytes(32).toString("hex");
    const id = randomUUID();
    const commitment = disclosureCommitment("payment", id, salt, text, DISCLOSURE_ALG);
    await tx.insert(t.recordDisclosures).values({ id, orgId: ctx.orgId, recordKind: "payment", recordId: orderId, recordText: text, salt, commitment, hashAlg: DISCLOSURE_ALG, createdBy: ctx.userId, createdAt: now });
    const day = utcDay(now);
    const d = await ensureDailyRoot(tx, ctx.orgId, day, "on_demand", now);
    const i = d.tree.indexOf("disclosure", id);
    if (i < 0) throw new Error("the disclosure commitment is not in today's leaves");
    const proof: RecordProof = {
      type: "clearline.record-proof", v: 1, organisation: ctx.orgId,
      note: "Hash-based selective disclosure, not a zero-knowledge proof: this file reveals this one record (and its salt), and proves Clearline committed to exactly it in a signed daily root. It reveals nothing about other records.",
      record: { kind: "payment", id: orderId, text }, salt, commitment, hashAlg: DISCLOSURE_ALG,
      leaf: { kind: "disclosure", ref: id, value: commitment }, day, leafIndex: i, treeSize: d.tree.size, proof: d.tree.proofHex(i), root: d.root,
    };
    await serverAudit(tx, ctx, "merchant_payment_proof_created", "payment", orderId,
      `Shareable proof of ${orderId} created (disclosure ${id.slice(0, 8)}, root of ${day} with ${d.tree.size} leaves, ${d.root.signature.status === "signed" ? "signed" : "UNSIGNED"})`,
      { disclosureId: id, commitment, day, treeSize: d.tree.size, signed: d.root.signature.status === "signed" });
    return { proof, fileName: `clearline-proof-${ctx.orgSlug}-${orderId.replace(/[^A-Za-z0-9_-]/g, "")}.json` };
  });
}
