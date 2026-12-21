import "server-only";
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import type { GenericEndpointContext } from "@better-auth/core";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { emptyWorkspace } from "@/lib/clearline";
import { POLICY_VERSION } from "@/lib/clearline/legal";
import { BASE_CURRENCIES, isCountryCode, isTimeZone } from "@/lib/clearline/self-signup/countries";
import { selfSignupEnabled, signUpMethods, SIGN_UP_PATH } from "@/lib/clearline/self-signup/config";
import { TRUSTED_IP_HEADER } from "../auth-constants";
import { database } from "../db/client";
import { withProvisioning } from "../db/provisioning";
import { verifications } from "../db/schema";
import { emailSender } from "../email";
import { engineStateOf } from "../engine-store";
import { acceptPendingInvitations, normaliseEmail, neverSignsIn, SIGN_IN_CODE_ATTEMPTS, SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_MINUTES } from "../passwordless";
import { count, underLimit } from "../rate-limit";
import { membershipsFor } from "../tenant";
import { isDisposableEmail } from "./disposable";
import { turnstilePasses } from "./turnstile";

/**
 * v1/self-serve part A: SELF SIGN-UP. Anyone can create their own Clearline account, only when CLEARLINE_SELF_SIGNUP=1
 * (src/lib/clearline/self-signup/config.ts). It is a separate, explicit path ("Create your account" and its form); the
 * ordinary sign-in is NOT loosened: an unknown address on the sign-in page still gets the neutral refusal and no account.
 *
 * The person's address is ALWAYS proved before anything exists:
 *   - "Email me a code" and "Set a password": the form's answer is neutral; a 6-digit code goes to the address (10
 *     minutes, single use, 3 wrong tries, stored as an HMAC). Only a correct code creates the user, the organisation
 *     and the session, in that order. There is never an unverified account: a password is kept (as its scrypt hash)
 *     in the pending sign-up and becomes the account's password only once the code proves the address.
 *   - "Continue with Google": Better Auth creates the user on Google's callback only for a Google-VERIFIED address and
 *     only while this browser carries a sign-up ticket (the database hooks in src/server/auth.ts); the organisation is
 *     created before the first session.
 *
 * The sign-up intent is a short-lived PENDING SIGN-UP: a random 256-bit ticket in a signed, HttpOnly cookie
 * (`clearline.signup`, 30 minutes, Path=/api/auth, SameSite=Lax so it survives Google's redirect back), whose record
 * (the form's answers, the method, the code's HMAC, the attempts) is a Better Auth verification row under the HASHED
 * identifier `cl-signup:<ticket>`. Only the sign-up form creates one; the hooks accept a new Google user only with one.
 *
 * No enumeration: an address that already has an account gets the same answer (and, in its inbox, a note to sign in
 * instead, never a code); the answer never comes sooner than a fixed floor. Disposable addresses are refused (a
 * committed list), attempts are limited per network and per address (auth_rate_events), Turnstile when configured.
 */
export const SIGN_UP_TICKET_MINUTES = 30;
export const SIGN_UP_COOKIE = "signup";
export const NEUTRAL_SIGN_UP_SENT = `Check your e-mail. If this address can be used for a new account, a ${SIGN_IN_CODE_LENGTH}-digit code is on its way. It works once, for ${SIGN_IN_CODE_MINUTES} minutes.`;
export const GENERIC_SIGN_UP_CODE_ERROR = "That code did not work. It may be wrong, expired or already used. After 3 wrong tries, start again to get a new code.";
export const SIGN_UP_FAILED = "Your account could not be created. If you already have a Clearline account, sign in instead; otherwise start again.";
export const GOOGLE_SIGN_UP_ERROR = "We couldn't create your account with that Google account. Use a Google account whose address Google has verified, or another way below. If you already have an account, sign in instead.";

export type SignUpMethod = "google" | "code" | "password";

/** What a pending sign-up holds (JSON in the verification row's value). */
export interface PendingSignUp {
  v: 1;
  method: SignUpMethod;
  email: string | null;
  name: string; company: string; country: string; timezone: string; currency: string;
  policyVersion: string; acceptedAt: string;
  passwordHash: string | null;
  codeMac: string | null; codeExpiresAt: string | null;
  attempts: number;
  /** The address already has an account (or was over its limit): no code can ever work for this sign-up. */
  noCode: boolean;
}

// ---- validation --------------------------------------------------------------------------------------------------
const Text = (max: number) => z.string().trim().min(1, "Required.").max(max, `At most ${max} characters.`).refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Use letters, numbers and punctuation only.");
const Common = {
  name: Text(200),
  company: Text(200),
  country: z.string().refine(isCountryCode, "Choose a country."),
  timezone: z.string().refine(isTimeZone, "Choose a time zone."),
  currency: z.enum(BASE_CURRENCIES, { message: "Choose SGD, USD or AED." }),
  terms: z.literal(true, { message: "Tick the box to accept the Terms and Privacy Policy." }),
  turnstileToken: z.string().max(2048).optional(),
};
const EmailField = z.string().max(254).transform((v, c) => {
  const e = normaliseEmail(v);
  if (!e || neverSignsIn(e)) { c.addIssue({ code: "custom", message: "Enter a valid e-mail address." }); return z.NEVER; }
  return e;
});
export const SignUpInput = z.discriminatedUnion("method", [
  z.object({ method: z.literal("google"), ...Common }).strict(),
  z.object({ method: z.literal("code"), email: EmailField, ...Common }).strict(),
  z.object({ method: z.literal("password"), email: EmailField, password: z.string().min(12, "At least 12 characters.").max(128, "At most 128 characters."), ...Common }).strict(),
], { message: "Choose how to create your account." });
export type SignUpInputT = z.infer<typeof SignUpInput>;

/** Field errors as { field: message } (they say nothing about any account). */
export function fieldErrors(e: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of e.issues) { const k = String(i.path[0] ?? "form"); out[k] ??= i.message; }
  return out;
}

/** The organisation's slug from the company name (the database makes it unique). */
export function slugFor(company: string): string {
  const s = company.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return s.length >= 2 ? s : `org-${randomBytes(3).toString("hex")}`;
}

// ---- the pending sign-up (a Better Auth verification row under a hashed identifier) --------------------------------
type Ctx = GenericEndpointContext;
const identifierOf = (ticket: string) => `cl-signup:${ticket}`;
const codeMac = (ticket: string, code: string) => createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "").update(`clearline-signup-code:${ticket}:${code}`).digest("hex");
const sameMac = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const ticketCookie = (ctx: Ctx) => ctx.context.createAuthCookie(SIGN_UP_COOKIE, { maxAge: SIGN_UP_TICKET_MINUTES * 60, sameSite: "lax", path: "/api/auth" });

/** The ticket in this request's signed sign-up cookie, or null. */
export async function ticketOf(ctx: Ctx | null | undefined): Promise<string | null> {
  if (!ctx?.getSignedCookie) return null;
  const v = await ctx.getSignedCookie(ticketCookie(ctx).name, ctx.context.secret).catch(() => null);
  return typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
}

async function readPending(ctx: Ctx, ticket: string): Promise<{ id: string; raw: string; p: PendingSignUp } | null> {
  const v = await ctx.context.internalAdapter.findVerificationValue(identifierOf(ticket)).catch(() => null);
  if (!v || new Date(v.expiresAt).getTime() <= Date.now()) return null;
  try {
    const p = JSON.parse(v.value) as PendingSignUp;
    return p?.v === 1 ? { id: v.id, raw: v.value, p } : null;
  } catch { return null; }
}

/** Replace the record only if nobody changed it meanwhile (compare-and-set on the stored value). */
async function updatePending(id: string, raw: string, p: PendingSignUp): Promise<boolean> {
  const r = await database().update(verifications).set({ value: JSON.stringify(p), updatedAt: new Date() })
    .where(and(eq(verifications.id, id), eq(verifications.value, raw))).returning({ id: verifications.id });
  return r.length === 1;
}

/** Spend the pending sign-up (exactly once, whoever races for it). */
async function consumePending(ctx: Ctx, ticket: string): Promise<boolean> {
  const v = await ctx.context.internalAdapter.consumeVerificationValue(identifierOf(ticket)).catch(() => null);
  return !!v;
}

// ---- e-mails -----------------------------------------------------------------------------------------------------
const site = () => (process.env.CLEARLINE_ORIGIN ?? "").replace(/\/$/, "");
export function signUpCodeEmail(to: string, code: string) {
  return {
    to, kind: "sign_up_code",
    subject: `Your Clearline sign-up code: ${code}`,
    text: [
      `Your Clearline sign-up code is ${code}.`,
      "",
      `Enter it on the "Create your workspace" page within ${SIGN_IN_CODE_MINUTES} minutes. It works once.`,
      "",
      "If you did not ask to create a Clearline account, ignore this e-mail: nothing is created without this code. Clearline never asks you for this code by phone or chat.",
    ].join("\n"),
  };
}
export function signUpExistingEmail(to: string) {
  return {
    to, kind: "sign_up_existing",
    subject: "You already have a Clearline account",
    text: [
      "Someone, probably you, tried to create a new Clearline account with this address. You already have one, so no new account was created.",
      "",
      `Sign in instead${site() ? ` at ${site()}/control/sign-in` : " on the Clearline sign-in page"}. If you have forgotten your password, use "Forgot your password?" there.`,
      "",
      "If this was not you, ignore this e-mail: nothing has changed.",
    ].join("\n"),
  };
}

// ---- timing: the code/password answer never comes sooner than a floor (it must not reveal an existing account) ----
let floorMs = 1500;
/** Tests only. */
export function setSignUpFloorForTests(ms: number) { floorMs = ms; }
const pad = async (started: number) => { const left = floorMs - (Date.now() - started); if (left > 0) await new Promise((r) => setTimeout(r, left)); };

// ---- completing a sign-up ------------------------------------------------------------------------------------------
export interface Completed { orgId: string; orgSlug: string; sampleOrgSlug: string | null; createdUser: boolean }

/** One provisioning transaction (prov_selfserve_signup), then every pending invitation for the address is accepted. */
export async function completeSignUp(userId: string, email: string, p: PendingSignUp): Promise<Completed> {
  const rows = await withProvisioning({ userId }, (tx) => tx.call("prov_selfserve_signup", [
    userId, email, p.name, p.passwordHash, p.company, slugFor(p.company), p.country, p.timezone, p.currency, p.policyVersion,
    new Date(p.acceptedAt), engineStateOf(emptyWorkspace()),
  ]));
  const r = rows[0] ?? {};
  const done: Completed = { orgId: String(r.org_id), orgSlug: String(r.org_slug), sampleOrgSlug: r.sample_org_slug ? String(r.sample_org_slug) : null, createdUser: r.created_user === true };
  if (!done.sampleOrgSlug) console.warn(JSON.stringify({ event: "self_signup_no_sample_company", orgId: done.orgId }));
  try { await acceptPendingInvitations(userId); } catch (e) { console.error(JSON.stringify({ event: "self_signup_invitations_not_accepted", code: (e as { code?: string }).code ?? "unknown" })); }
  console.info(JSON.stringify({ event: "self_signup_completed", orgId: done.orgId, method: p.method, sampleCompany: !!done.sampleOrgSlug }));
  return done;
}

const refuseCode = () => APIError.from("BAD_REQUEST", { code: "INVALID_CODE", message: GENERIC_SIGN_UP_CODE_ERROR });
const notFound = () => APIError.from("NOT_FOUND", { code: "NOT_FOUND", message: "Not found." });
const ipOf = (ctx: Ctx) => ctx.request?.headers.get(TRUSTED_IP_HEADER) ?? null;

// ---- the Better Auth endpoints (reachable only through src/server/auth-route.ts, only while sign-up is on) ----------
export const selfSignupPlugin = () => ({
  id: "clearline-self-signup",
  endpoints: {
    /**
     * The form. Validates every field, applies the limits and Turnstile, and starts a pending sign-up (the ticket cookie).
     * "code"/"password": always the same neutral answer, no sooner than the floor. "google": the browser then starts
     * "Sign in with Google" (POST /sign-in/social), and Google's callback finishes the sign-up.
     */
    signUpStart: createAuthEndpoint("/clearline/create-account/start", { method: "POST", body: z.record(z.string(), z.unknown()) }, async (ctx) => {
      if (!selfSignupEnabled()) throw notFound();
      const started = Date.now();
      const ip = ipOf(ctx);
      if (!(await underLimit("signup_start_ip", ip))) throw APIError.from("TOO_MANY_REQUESTS", { code: "TOO_MANY_ATTEMPTS", message: "Too many sign-up attempts from this network. Try again in an hour." });
      await count("signup_start_ip", ip);
      const parsed = SignUpInput.safeParse(ctx.body);
      if (!parsed.success) throw new APIError("BAD_REQUEST", { code: "INVALID_FIELDS", message: "Check the highlighted fields.", fields: fieldErrors(parsed.error) });
      const v = parsed.data;
      const methods = signUpMethods();
      if (!(v.method === "google" ? methods.google : v.method === "code" ? methods.emailCode : methods.password)) throw APIError.from("BAD_REQUEST", { code: "METHOD_UNAVAILABLE", message: "That way of creating an account is not available here." });
      if (!(await turnstilePasses(v.turnstileToken, ip))) throw APIError.from("BAD_REQUEST", { code: "CHALLENGE_FAILED", message: "We could not confirm you are a person. Complete the check, then try again." });
      const email = v.method === "google" ? null : v.email;
      if (email && isDisposableEmail(email)) throw new APIError("BAD_REQUEST", { code: "DISPOSABLE_EMAIL", message: "Use a permanent e-mail address: temporary (disposable) addresses cannot create an account.", fields: { email: "Use a permanent e-mail address." } });

      const ticket = randomBytes(32).toString("base64url");
      const p: PendingSignUp = {
        v: 1, method: v.method, email, name: v.name, company: v.company, country: v.country, timezone: v.timezone, currency: v.currency,
        policyVersion: POLICY_VERSION, acceptedAt: new Date().toISOString(),
        // hashed for an existing address too, so both answers take the same work
        passwordHash: v.method === "password" ? await hashPassword(v.password) : null,
        codeMac: null, codeExpiresAt: null, attempts: 0, noCode: true,
      };
      let mail: ReturnType<typeof signUpCodeEmail> | ReturnType<typeof signUpExistingEmail> | null = null;
      if (email) {
        const accountOk = await underLimit("signup_start_account", email);
        await count("signup_start_account", email);
        if (accountOk) {
          if (await ctx.context.internalAdapter.findUserByEmail(email).catch(() => null)) mail = signUpExistingEmail(email);
          else {
            const code = String(randomInt(0, 10 ** SIGN_IN_CODE_LENGTH)).padStart(SIGN_IN_CODE_LENGTH, "0");
            Object.assign(p, { codeMac: codeMac(ticket, code), codeExpiresAt: new Date(Date.now() + SIGN_IN_CODE_MINUTES * 60_000).toISOString(), noCode: false });
            mail = signUpCodeEmail(email, code);
          }
        }
      }
      await ctx.context.internalAdapter.createVerificationValue({ identifier: identifierOf(ticket), value: JSON.stringify(p), expiresAt: new Date(Date.now() + SIGN_UP_TICKET_MINUTES * 60_000) });
      await ctx.setSignedCookie(ticketCookie(ctx).name, ticket, ctx.context.secret, ticketCookie(ctx).attributes);
      if (!email) return ctx.json({ status: true });
      if (mail) {
        try { await emailSender({ required: true }).send(mail); }
        catch (e) { console.error(JSON.stringify({ event: "sign_up_email_failed", kind: mail.kind, error: e instanceof Error ? e.name : "unknown" })); }
      }
      await pad(started);
      return ctx.json({ status: true, message: NEUTRAL_SIGN_UP_SENT });
    }),

    /** The code from the e-mail: creates the user, the organisation and the session; one generic refusal for every failure. */
    signUpVerify: createAuthEndpoint("/clearline/create-account/verify", { method: "POST", body: z.record(z.string(), z.unknown()) }, async (ctx) => {
      if (!selfSignupEnabled()) throw notFound();
      const ip = ipOf(ctx);
      if (!(await underLimit("signup_verify_ip", ip))) throw APIError.from("TOO_MANY_REQUESTS", { code: "TOO_MANY_ATTEMPTS", message: "Too many attempts from this network. Try again in 15 minutes." });
      const failed = async () => { await count("signup_verify_ip", ip); return refuseCode(); };
      const ticket = await ticketOf(ctx);
      const code = typeof ctx.body.code === "string" ? ctx.body.code.replace(/\s/g, "") : "";
      if (!ticket || !new RegExp(`^[0-9]{${SIGN_IN_CODE_LENGTH}}$`).test(code)) throw await failed();
      const rec = await readPending(ctx, ticket);
      if (!rec || rec.p.method === "google" || !rec.p.email || rec.p.attempts >= SIGN_IN_CODE_ATTEMPTS) throw await failed();
      const p = rec.p;
      const ok = !p.noCode && !!p.codeMac && !!p.codeExpiresAt && new Date(p.codeExpiresAt).getTime() > Date.now() && sameMac(codeMac(ticket, code), p.codeMac);
      if (!ok) {
        await updatePending(rec.id, rec.raw, { ...p, attempts: p.attempts + 1 });
        throw await failed();
      }
      if (!(await consumePending(ctx, ticket))) throw await failed();
      const userId = randomUUID();
      let done: Completed;
      try { done = await completeSignUp(userId, p.email!, p); }
      catch (e) {
        console.error(JSON.stringify({ event: "self_signup_refused", error: (e as Error).message?.startsWith("provisioning") ? "provisioning" : e instanceof Error ? e.name : "unknown" }));
        throw APIError.from("CONFLICT", { code: "SIGN_UP_FAILED", message: SIGN_UP_FAILED });
      }
      const user = await ctx.context.internalAdapter.findUserById(userId);
      const session = user ? await ctx.context.internalAdapter.createSession(userId, false) : null;
      if (!user || !session) throw APIError.from("INTERNAL_SERVER_ERROR", { code: "FAILED_TO_CREATE_SESSION", message: "Your account was created. Sign in to continue." });
      await setSessionCookie(ctx, { session, user });
      ctx.setCookie(ticketCookie(ctx).name, "", { ...ticketCookie(ctx).attributes, maxAge: 0 });
      return ctx.json({ ok: true, orgSlug: done.orgSlug, redirect: "/control/merchant/getting-started" });
    }),
  },
}) satisfies BetterAuthPlugin;

// ---- Google: used by the database hooks in src/server/auth.ts -----------------------------------------------------

/** The valid, unspent Google sign-up behind this request's ticket cookie (only while sign-up is on with Google). */
export async function googleSignUpOf(ctx: Ctx | null | undefined): Promise<{ ticket: string; p: PendingSignUp } | null> {
  if (!ctx || !signUpMethods().google) return null;
  const ticket = await ticketOf(ctx);
  if (!ticket) return null;
  const rec = await readPending(ctx, ticket);
  return rec && rec.p.method === "google" ? { ticket, p: rec.p } : null;
}

/**
 * Before the first session after Google: when this browser carries a Google sign-up ticket and the person has no
 * organisation yet (a new user, created moments ago by the user hook), the sign-up is completed now (organisation,
 * Admin, Viewer of the sample company). A person who already belongs to an organisation just signs in: the ticket is
 * spent and nothing is created. Throws when completion fails (the caller refuses the sign-in).
 */
export async function finishGoogleSignUp(ctx: Ctx | null | undefined, user: { id: string; email: string; name: string }): Promise<boolean> {
  const g = await googleSignUpOf(ctx);
  if (!g || !ctx) return false;
  if (!(await consumePending(ctx, g.ticket))) return false;
  ctx.setCookie?.(ticketCookie(ctx).name, "", { ...ticketCookie(ctx).attributes, maxAge: 0 });
  const email = normaliseEmail(user.email);
  if (!email) return false;
  if ((await membershipsFor({ userId: user.id, name: user.name, email })).length > 0) return false;
  if (isDisposableEmail(email)) throw new Error("disposable address");
  await completeSignUp(user.id, email, g.p);
  return true;
}

export { SIGN_UP_PATH };
