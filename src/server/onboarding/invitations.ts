import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { ROLE_LABELS, type AppRole } from "../authz";
import type { EmailSender } from "../email";
import { withProvisioning } from "../db/provisioning";
import { RequestRefused } from "../errors";
import { invitationSignInLines } from "../passwordless";

/**
 * v1 phase 1.1 invitations: invite-only onboarding. An invitation is a one-time token (32 random bytes) whose
 * SHA-256 alone is stored; the token travels only in the email, inside the link's #fragment (a fragment is never
 * sent to a server, so it does not reach access logs). It expires after INVITATION_HOURS and is single-use.
 */
export const INVITATION_HOURS = 72; // [ASSUMPTION] three days; the database caps any invitation at 7 days

export const Email = z.string().trim().toLowerCase().max(254).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "not an email address");

export interface NewToken { token: string; sha256: string; expiresAt: Date }
export const tokenSha256 = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
export function newInvitationToken(now = new Date()): NewToken {
  const token = randomBytes(32).toString("base64url");
  return { token, sha256: tokenSha256(token), expiresAt: new Date(now.getTime() + INVITATION_HOURS * 3600_000) };
}

export function invitationLink(token: string, origin = process.env.CLEARLINE_ORIGIN): string {
  if (!origin) throw new RequestRefused(409, "ORIGIN_NOT_CONFIGURED", "CLEARLINE_ORIGIN is not set, so no invitation link can be made.");
  return `${origin.replace(/\/$/, "")}/control/invite#token=${token}`;
}

/**
 * The invitation email: plain text, no tracking, the organisation's name and the role only. v1/email-access: when
 * "Sign in with Google" or "Email me a sign-in code" is on, it also says the invitee can simply sign in with this
 * address (the invitation is accepted at that sign-in); the link to set a password always works too.
 */
export function invitationEmail(input: { to: string; orgName: string; role: AppRole; token: string; expiresAt: Date }) {
  const passwordless = invitationSignInLines();
  return {
    to: input.to,
    kind: "invitation",
    subject: `You are invited to ${input.orgName} on Clearline`,
    text: [
      `You have been invited to join ${input.orgName} on Clearline as ${ROLE_LABELS[input.role]}.`,
      "",
      ...passwordless,
      passwordless.length ? "Or open this link to choose a password and accept the invitation:" : "Open this link to choose your password and accept the invitation:",
      invitationLink(input.token),
      "",
      `The link works once and expires on ${input.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`,
      "If you did not expect this invitation, ignore this email: nothing happens unless the link is opened and accepted.",
    ].join("\n"),
  };
}

/**
 * Create an invitation (through `create`, inside a transaction) and send its email in the same transaction: if the
 * sender refuses, the invitation is rolled back, so an invitation never exists that nobody was told about. `sender`
 * is bound to that transaction (`emailSender({ required: true, prov: tx })` or `{ tx }`), so with the local outbox the
 * email row commits or rolls back with the invitation.
 */
export async function inviteAndSend<T>(create: (t: NewToken) => Promise<T>, mail: (t: NewToken) => ReturnType<typeof invitationEmail>, sender: EmailSender): Promise<T> {
  const t = newInvitationToken();
  const out = await create(t);
  await sender.send(mail(t));
  return out;
}

/**
 * How an invitation reached its invitee: by email (v1/email-access: the same one-time link is ALSO returned to the
 * inviter once, to copy if the email is slow or filtered), or only as that link (no sender). Never stored.
 */
export type InvitationDelivery = { delivery: "email"; link: string; expiresAt: string } | { delivery: "link"; link: string; expiresAt: string };

/**
 * Like `inviteAndSend`, and the absolute one-time link is returned to the inviter ONCE in both cases: with a sender the
 * invitation is also emailed (delivery "email"); with none (`sender` null) the link is the only delivery ("link"), to
 * copy and pass on. Only the token's SHA-256 is stored, as before; the link exists only in this response (never in a
 * log, the audit row or an idempotency record), so it is shown once.
 */
export async function inviteAndDeliver<T extends object>(create: (t: NewToken) => Promise<T>, mail: (t: NewToken) => ReturnType<typeof invitationEmail>, sender: EmailSender | null): Promise<T & InvitationDelivery> {
  if (sender) {
    const t = newInvitationToken();
    const link = invitationLink(t.token); // refused before anything is written when CLEARLINE_ORIGIN is not set
    const out = await create(t);
    await sender.send(mail(t));
    return { ...out, delivery: "email" as const, link, expiresAt: t.expiresAt.toISOString() };
  }
  const t = newInvitationToken();
  const link = invitationLink(t.token); // refused before anything is written when CLEARLINE_ORIGIN is not set
  const out = await create(t);
  return { ...out, delivery: "link" as const, link, expiresAt: t.expiresAt.toISOString() };
}

export const AcceptInput = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "This invitation link is not complete. Open the link from the email again."),
  name: z.string().trim().min(1).max(200).optional(),
  password: z.string().min(12, "Choose a password of at least 12 characters.").max(128).optional(),
}).strict();

/**
 * Accept an invitation (the invitee is not signed in). A new person chooses a name and a password (Better Auth's own
 * hashing); a person who already has an account just joins and keeps their password.
 */
export async function acceptInvitation(input: z.input<typeof AcceptInput>) {
  const v = AcceptInput.parse(input);
  const hash = v.password ? await hashPassword(v.password) : null;
  const rows = await withProvisioning({}, (tx) => tx.call("prov_accept_invitation", [tokenSha256(v.token), randomUUID(), v.name ?? null, hash]));
  const r = rows[0] as { org_slug: string; role: string; existing_user: boolean };
  return { orgSlug: r.org_slug, role: r.role, existingUser: r.existing_user };
}
