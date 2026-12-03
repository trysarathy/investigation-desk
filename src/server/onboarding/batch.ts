import "server-only";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { ROLE_LABELS, type AppRole } from "../authz";
import { withProvisioning } from "../db/provisioning";
import { invitationSender } from "../email";
import { AccessDenied, type Principal } from "../tenant";
import { SAMPLE_COMPANY_MODE } from "@/lib/clearline/sample/labels";
import { landingOrg } from "@/lib/clearline/sample/orgs";
import { AcceptInput, acceptInvitation, Email, invitationEmail, invitationLink, inviteAndDeliver, tokenSha256 } from "./invitations";
import { invitationSignInLines } from "../passwordless";
import { requirePlatformOperator } from "./platform";
import { MEMBER_ROLES } from "./wizard";

/**
 * v1/email-access part C: ONE invitation that adds a person to SEVERAL organisations (live organisations and sample
 * companies), a role in each (Viewer by default), sent by a platform operator from /control/platform as one email or
 * one copyable link. The database (drizzle/0097) re-checks the operator, every organisation and every role, keeps one
 * ordinary pending org_invitations row per organisation (so revoke, the members page and sign-in acceptance keep
 * working) and audits in each organisation. Org Admins keep their single-organisation invite on the members page.
 */
export const PROVIDER_MEMBER_ROLES = ["provider_admin", "provider_ops"] as const satisfies readonly AppRole[];
/** The role each row starts with: Viewer for a merchant; Provider Ops (the provider's least role; it has no Viewer) for a provider. */
export const defaultRoleFor = (kind: string): AppRole => (kind === "provider" ? "provider_ops" : "viewer");
export const rolesFor = (kind: string): readonly AppRole[] => (kind === "provider" ? PROVIDER_MEMBER_ROLES : MEMBER_ROLES);

export interface InviteTarget { id: string; slug: string; name: string; kind: "merchant" | "provider"; dataMode: "live" | "sample_company" }

/** The organisations an operator may invite a person to (live organisations and sample companies). */
export async function inviteTargets(p: Principal): Promise<InviteTarget[]> {
  await requirePlatformOperator(p);
  const rows = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_platform_invite_targets", []));
  return rows.map((r) => ({ id: String(r.id), slug: String(r.slug), name: String(r.name), kind: r.kind === "provider" ? "provider" : "merchant", dataMode: r.data_mode === SAMPLE_COMPANY_MODE ? "sample_company" : "live" }));
}

const AnyRole = z.enum([...MEMBER_ROLES, ...PROVIDER_MEMBER_ROLES]);
export const InvitePersonInput = z.object({
  email: Email,
  organisations: z.array(z.object({ orgId: z.uuid(), role: AnyRole.default("viewer") }).strict()).min(1, "Choose at least one organisation.").max(50),
}).strict();

export interface BatchLine { orgName: string; kind: string; dataMode: string; role: AppRole }

/** The one email for the whole batch: every organisation and the role in it; plain text, no tracking. */
export function batchInvitationEmail(input: { to: string; lines: BatchLine[]; token: string; expiresAt: Date }): ReturnType<typeof invitationEmail> {
  const first = input.lines[0];
  const base = invitationEmail({ to: input.to, orgName: first.orgName, role: first.role, token: input.token, expiresAt: input.expiresAt });
  const many = input.lines.length > 1;
  const passwordless = invitationSignInLines();
  return {
    ...base,
    subject: many ? `You are invited to ${input.lines.length} organisations on Clearline` : base.subject,
    text: [
      many ? "You have been invited to join these organisations on Clearline:" : `You have been invited to join ${first.orgName} on Clearline as ${ROLE_LABELS[first.role]}.`,
      ...(many ? input.lines.map((l) => `- ${l.orgName} as ${ROLE_LABELS[l.role]}${l.dataMode === SAMPLE_COMPANY_MODE ? " (a sample company: fictional data)" : ""}`) : []),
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
 * Invite one person to several organisations, in one provisioning transaction (the email is sent inside it; with no
 * email sender the one-time link is returned once to the operator, exactly like the console's other invitations).
 */
export async function invitePerson(p: Principal, input: z.input<typeof InvitePersonInput>) {
  const v = InvitePersonInput.parse(input);
  await requirePlatformOperator(p);
  return withProvisioning({ userId: p.userId }, async (tx) => {
    let lines: (BatchLine & { orgId: string; invitationId: string })[] = [];
    let batchId = "";
    const out = await inviteAndDeliver(async (t) => {
      const rows = await tx.call("prov_platform_invite_person", [v.email, v.organisations.map((o) => ({ org_id: o.orgId, role: o.role })), t.sha256, t.expiresAt]);
      batchId = String(rows[0]?.batch_id ?? "");
      lines = rows.map((r) => ({ orgId: String(r.org_id), invitationId: String(r.invitation_id), orgName: String(r.org_name), kind: String(r.org_kind), dataMode: String(r.data_mode), role: r.role as AppRole }));
      return { batchId };
    }, (t) => batchInvitationEmail({ to: v.email, lines, token: t.token, expiresAt: t.expiresAt }), invitationSender({ prov: tx }));
    return { ...out, batchId, organisations: lines.map((l) => ({ orgId: l.orgId, invitationId: l.invitationId, name: l.orgName, kind: l.kind, dataMode: l.dataMode, role: l.role, roleLabel: ROLE_LABELS[l.role] })) };
  });
}

export interface JoinedOrg { slug: string; name: string; kind: string; dataMode: string; role: string; roleLabel: string }

/** The database's answer to an unknown, used, revoked or expired link (the same for a single invitation and a batch). */
const isInvalidLink = (e: unknown) => e instanceof AccessDenied && e.status === 403 && /^This invitation link is not valid/.test(e.message);

/**
 * Accept an invitation link: a single invitation first, then a batch with the same token. An unknown, used, revoked
 * or expired link gets the same neutral refusal either way. `landing`: the sample company to select when the person
 * now belongs to a sample company and a live organisation (from this batch); null otherwise.
 */
export async function acceptAnyInvitation(input: z.input<typeof AcceptInput>) {
  const v = AcceptInput.parse(input);
  try {
    return { ...(await acceptInvitation(v)), organisations: null as JoinedOrg[] | null, landing: null as string | null };
  } catch (e) { if (!isInvalidLink(e)) throw e; }
  const hash = v.password ? await hashPassword(v.password) : null;
  const rows = await withProvisioning({}, (tx) => tx.call("prov_accept_invitation_batch", [tokenSha256(v.token), randomUUID(), v.name ?? null, hash]));
  const organisations: JoinedOrg[] = rows.map((r) => ({ slug: String(r.org_slug), name: String(r.org_name), kind: String(r.org_kind), dataMode: String(r.data_mode), role: String(r.role),
    roleLabel: ROLE_LABELS[r.role as AppRole] ?? String(r.role) }));
  const landing = landingOrg(organisations);
  const first = organisations.find((o) => o.slug === landing) ?? organisations[0];
  return { orgSlug: first.slug, role: first.role, existingUser: rows[0].existing_user === true, organisations, landing };
}
