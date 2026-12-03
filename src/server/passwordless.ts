import "server-only";
import { withProvisioning } from "./db/provisioning";
import { emailSender, type EmailMessage } from "./email";
import { signInMethods } from "./auth-methods";

/**
 * v1/email-access Part A: passwordless sign-in ("Sign in with Google", "Email me a sign-in code"). Invite-only:
 *
 * - An address may sign in this way only when prov_signin_eligible (drizzle/0096) says so: a pending, unexpired
 *   invitation, or a user with an active membership, or an active platform operator; never an address ending in
 *   ".invalid" (the sample company's fictional people). There is no self sign-up.
 * - The check runs before a sign-in code is sent (src/server/auth-route.ts) and again, in Better Auth's database hooks
 *   (src/server/auth.ts), before a user is created and before every passwordless session.
 * - Every answer the person sees is the same for an invited, an unknown and a refused address (NEUTRAL_CODE_SENT,
 *   GENERIC_CODE_ERROR, GOOGLE_ERROR), so the page never reveals who has an account.
 * - After a passwordless sign-in every pending invitation for the address is accepted (prov_accept_pending_invitations).
 * - A passwordless session carries no second-factor proof: the MFA gate (src/server/mfa-gate.ts) still sends an
 *   Admin, an Approver or an Auditor to the Security page first.
 */
export const SIGN_IN_CODE_MINUTES = 10;
export const SIGN_IN_CODE_LENGTH = 6;
/** Wrong guesses allowed for one code; the code is then dead and a new one must be asked for. */
export const SIGN_IN_CODE_ATTEMPTS = 3;

export const NEUTRAL_CODE_SENT = `If this address is invited to Clearline, a code is on its way. It works once, for ${SIGN_IN_CODE_MINUTES} minutes.`;
export const GENERIC_CODE_ERROR = "That code did not work. It may be wrong, expired or already used. Ask for a new code and try again.";
export const GOOGLE_ERROR = "We couldn't sign you in with that Google account. If you were invited, use the Google account for the address the invitation was sent to.";

/** Better Auth endpoint paths whose sessions are passwordless (the hooks key on these). */
export function isPasswordlessPath(path: string | undefined | null): "email_code" | "google" | null {
  if (!path) return null;
  if (path === "/sign-in/email-otp") return "email_code";
  if (path === "/callback/:id" || path === "/callback/google") return "google";
  return null;
}

/** The address as it is compared everywhere (trimmed, lower-case), or null when it is not an e-mail address. */
export function normaliseEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(e) ? e : null;
}

/** Fictional addresses (".invalid", RFC 2606: the sample company's people) never sign in. */
export const neverSignsIn = (email: string) => /\.invalid$/i.test(email.trim());

/**
 * Whether `email` may sign in without a password. Any failure (no provisioning login configured, a database error)
 * answers false: refusing is always safe, and the caller's answer to the person is the same either way.
 */
export async function signInEligible(email: string): Promise<boolean> {
  const e = normaliseEmail(email);
  if (!e || neverSignsIn(e)) return false;
  try {
    const rows = await withProvisioning({}, (tx) => tx.call("prov_signin_eligible", [e]));
    return rows[0]?.prov_signin_eligible === true;
  } catch (err) {
    console.error(JSON.stringify({ event: "passwordless_eligibility_unavailable", code: (err as { code?: string }).code ?? "unknown" }));
    return false;
  }
}

/** Accept every pending, unexpired invitation for this user's address (as that user). Returns how many. */
export async function acceptPendingInvitations(userId: string): Promise<number> {
  const rows = await withProvisioning({ userId }, (tx) => tx.call("prov_accept_pending_invitations", [userId]));
  return Number(rows[0]?.prov_accept_pending_invitations ?? 0);
}

/** The sign-in code e-mail: plain text, the code and its lifetime only. */
export function signInCodeEmail(to: string, code: string, origin = process.env.CLEARLINE_ORIGIN ?? ""): EmailMessage {
  return {
    to,
    kind: "sign_in_code",
    subject: `Your Clearline sign-in code: ${code}`,
    text: [
      `Your Clearline sign-in code is ${code}.`,
      "",
      `Enter it on the sign-in page${origin ? ` (${origin.replace(/\/$/, "")}/control/sign-in)` : ""} within ${SIGN_IN_CODE_MINUTES} minutes. It works once.`,
      "",
      "If you did not ask for this code, ignore this e-mail: nobody can sign in without it. Clearline never asks you for this code by phone or chat.",
    ].join("\n"),
  };
}

/** Better Auth's sendVerificationOTP callback: only sign-in codes are ever sent (the other code types are unreachable). */
export async function sendSignInCode(input: { email: string; otp: string; type: string }): Promise<void> {
  if (input.type !== "sign-in") return;
  await emailSender({ required: true }).send(signInCodeEmail(input.email, input.otp));
}

/** What the invitation e-mail may say about signing in (only the methods that are on). */
export function invitationSignInLines(env: Record<string, string | undefined> = process.env): string[] {
  const m = signInMethods(env);
  const ways = [m.google ? "\"Sign in with Google\"" : null, m.emailCode ? "\"Email me a sign-in code\"" : null].filter(Boolean) as string[];
  if (!ways.length) return [];
  const origin = (env.CLEARLINE_ORIGIN ?? "").replace(/\/$/, "");
  return [
    `You can sign in with this address using ${ways.join(" or ")}${origin ? ` at ${origin}/control/sign-in` : " on the Clearline sign-in page"}: no password needed.`,
    "",
  ];
}
