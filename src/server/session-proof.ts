import "server-only";
import { createHash } from "node:crypto";
import type { SessionInfo } from "./auth";
import type { TenantContext } from "./tenant";

/**
 * ledger-grade part 4: the signed-in session behind a request's tenant context, for the signed approval statement
 * (which session decided, and when it last proved its second factor). Set where the context is made from the session
 * (control-http tenantFrom, control-page pageContext); read by the approval statement. A context made any other way
 * (a job, a test helper) has none, and the statement then records null: it never invents a verification.
 * The session id itself is never stored, only its SHA-256 (it links to the sessions row without being one).
 */
export interface SessionProof { sessionIdSha256: string; secondFactorVerifiedAt: string | null; reauthenticatedAt: string | null }

const proofs = new WeakMap<TenantContext, SessionProof>();

export function rememberSession(ctx: TenantContext, s: SessionInfo): void {
  proofs.set(ctx, {
    sessionIdSha256: createHash("sha256").update(s.sessionId).digest("hex"),
    secondFactorVerifiedAt: s.mfaVerifiedAt?.toISOString() ?? null,
    reauthenticatedAt: s.reauthenticatedAt?.toISOString() ?? null,
  });
}

export const sessionProofOf = (ctx: TenantContext): SessionProof | null => proofs.get(ctx) ?? null;
