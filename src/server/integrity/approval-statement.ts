import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { sha256HexOf, utf8 } from "@/lib/clearline/integrity/bytes";
import { HASH_ALG } from "@/lib/clearline/integrity/algorithms";
import { statementText, type ApprovalStatement, type Signature } from "@/lib/clearline/integrity/statements";
import type { Tx } from "../db/client";
import * as t from "../db/schema";
import { RULE_SET_VERSION } from "../runs";
import { sessionProofOf } from "../session-proof";
import type { TenantContext } from "../tenant";
import { signBytes, signingKey } from "./signing";
import { isSampleOrg, SAMPLE_NOT_SIGNED_REASON } from "./sample";

/**
 * ledger-grade part 4: every approval decision gets a signed statement, stored with it (approval_statements): who
 * decided (user id, name, the session's SHA-256 and when that session last proved its second factor: TOTP or passkey,
 * from the existing session), what (the request's kind, subject, version and payload SHA-256, the amount when the
 * request has one), the decision and reason, when, and the rule-set version. Signed with the Clearline key (Ed25519)
 * or stored UNSIGNED. The approval logic itself is unchanged: this only records what was decided, after the decision.
 */

type Req = typeof t.approvalRequests.$inferSelect;
type Dec = typeof t.approvalDecisions.$inferSelect;

function amountOf(payload: unknown): { amountMinor: string | null; currency: string | null } {
  const look = (o: unknown): { amountMinor: string | null; currency: string | null } | null => {
    if (!o || typeof o !== "object") return null;
    const r = o as Record<string, unknown>;
    if ((typeof r.amountMinor === "string" || typeof r.amountMinor === "number" || typeof r.amountMinor === "bigint") && typeof r.currency === "string") return { amountMinor: String(r.amountMinor), currency: r.currency };
    return null;
  };
  const top = look(payload);
  if (top) return top;
  if (payload && typeof payload === "object") for (const v of Object.values(payload as Record<string, unknown>)) { const x = look(v); if (x) return x; }
  return { amountMinor: null, currency: null };
}

export async function recordApprovalStatement(tx: Tx, ctx: TenantContext, req: Req, dec: Dec): Promise<{ signed: boolean }> {
  const s = sessionProofOf(ctx);
  const statement: ApprovalStatement = {
    type: "clearline.approval-statement", v: 1, organisation: ctx.orgId,
    decision: { id: dec.id, requestId: req.id, decision: dec.decision, reason: dec.reason, decidedAt: dec.createdAt.toISOString() },
    approver: { userId: ctx.userId, name: ctx.name, sessionIdSha256: s?.sessionIdSha256 ?? null, secondFactorVerifiedAt: s?.secondFactorVerifiedAt ?? null, reauthenticatedAt: s?.reauthenticatedAt ?? null },
    subject: { kind: req.subjectKind, id: req.subjectId, version: req.version, payloadSha256: req.payloadSha256, payloadSha256Alg: req.payloadSha256Alg ?? HASH_ALG, ...amountOf(req.payload) },
    rules: { ruleSetVersion: RULE_SET_VERSION, requestVersion: req.version },
  };
  const text = statementText(statement);
  // v1/email-access: a sample company's statements are never signed (drizzle/0098 refuses a signature for one too)
  const sample = await isSampleOrg(tx, ctx.orgId);
  const key = sample ? null : signingKey();
  const sig = sample ? { status: "UNSIGNED" as const, reason: SAMPLE_NOT_SIGNED_REASON } : signBytes(utf8(text), key);
  await tx.insert(t.approvalStatements).values({ orgId: ctx.orgId, decisionId: dec.id, requestId: req.id, statement: text, statementSha256: sha256HexOf(text), hashAlg: HASH_ALG,
    signature: sig.status === "signed" ? sig.value : null, sigAlg: sig.status === "signed" ? sig.alg : null, keyId: sig.status === "signed" ? sig.keyId : null });
  return { signed: sig.status === "signed" };
}

export interface StoredApprovalStatement { requestId: string; statement: ApprovalStatement; text: string; sha256: string; signature: Signature }

/** The stored statements of some requests (for the Approvals page and packs). */
export async function approvalStatementsFor(tx: Tx, orgId: string, requestIds: readonly string[]): Promise<Map<string, StoredApprovalStatement>> {
  if (!requestIds.length) return new Map();
  const rows = await tx.select().from(t.approvalStatements).where(and(eq(t.approvalStatements.orgId, orgId), inArray(t.approvalStatements.requestId, [...requestIds])));
  return new Map(rows.map((r) => [r.requestId, {
    requestId: r.requestId, text: r.statement, sha256: r.statementSha256, statement: JSON.parse(r.statement) as ApprovalStatement,
    signature: r.signature ? { status: "signed", alg: r.sigAlg!, keyId: r.keyId!, value: r.signature } : { status: "UNSIGNED", reason: "No Clearline signing key was configured when this decision was recorded." },
  } satisfies StoredApprovalStatement]));
}
