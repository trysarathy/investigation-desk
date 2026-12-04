import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { emailOTP } from "better-auth/plugins/email-otp";
import { APIError } from "better-auth/api";
import { headers as nextHeaders } from "next/headers";
import { eq } from "drizzle-orm";
import { database } from "./db/client";
import * as schema from "./db/schema";
import type { Principal } from "./tenant";
import { AccessDenied } from "./tenant";
import { clearlineSecurityPlugin } from "./auth-plugin";
import { sendPasswordResetEmail } from "./password-reset";
import { SECOND_FACTOR_PATHS, TRUSTED_IP_HEADER } from "./auth-constants";
import { signInMethods } from "./auth-methods";
import { acceptPendingInvitations, isPasswordlessPath, normaliseEmail, sendSignInCode, SIGN_IN_CODE_ATTEMPTS, SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_MINUTES, signInEligible } from "./passwordless";
import { selfSignupEnabled, selfSignupFlag } from "@/lib/clearline/self-signup/config";
import { finishGoogleSignUp, googleSignUpOf, selfSignupPlugin } from "./self-signup/signup";
import { isDisposableEmail } from "./self-signup/disposable";

/**
 * Session lifetime: ABSOLUTE 8 h from sign-in (enforced in currentSession: Better Auth's refresh would otherwise
 * extend it), refreshed at most hourly while in use. Revocation = deleting the session row.
 */
export const SESSION_SECONDS = 8 * 60 * 60;

export { TRUSTED_IP_HEADER, SECOND_FACTOR_PATHS } from "./auth-constants";

function build() {
  const origin = process.env.CLEARLINE_ORIGIN;
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!origin || !secret || secret.length < 32) throw new Error("CLEARLINE_ORIGIN and BETTER_AUTH_SECRET (≥ 32 chars) are required for Clearline Control sign-in");
  const knownIp = (req: Request) => !!req.headers.get(TRUSTED_IP_HEADER);
  // v1/email-access: each passwordless method exists only when its settings are present (src/server/auth-methods.ts).
  // With none of them, this configuration is exactly the previous one (no provider, no plugin, no hook takes effect).
  const methods = signInMethods();
  const passwordless = methods.google || methods.emailCode;
  // One refusal for every passwordless failure: the route and the page turn it into the neutral message.
  const refuse = () => new APIError("BAD_REQUEST", { code: "PASSWORDLESS_REFUSED", message: "Sign-in refused." });
  return betterAuth({
    appName: "Clearline Control",
    baseURL: origin,
    basePath: "/api/auth",
    secret,
    trustedOrigins: [origin],
    database: drizzleAdapter(database(), { provider: "pg", usePlural: true, schema }),
    // Accounts are created by an administrator (scripts/control/admin.ts); there is no public sign-up.
    emailAndPassword: {
      enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128, autoSignIn: false,
      // v1 1.2: password reset by e-mail. The token is single-use (consumed with the password change), lives 30
      // minutes and is stored hashed (verification.storeIdentifier below); every session of the user is revoked.
      resetPasswordTokenExpiresIn: 30 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => { await sendPasswordResetEmail(user, token); },
    },
    // Every verification identifier (reset tokens, second-factor challenges, passkey challenges) is stored as its
    // SHA-256: a database read never yields a usable token.
    verification: { storeIdentifier: "hashed" },
    session: {
      expiresIn: SESSION_SECONDS,
      updateAge: 60 * 60,
      // No cookie cache: every request checks the session row, so a revoked session stops working immediately.
      cookieCache: { enabled: false },
      additionalFields: {
        mfaVerifiedAt: { type: "date", required: false, input: false },
        reauthenticatedAt: { type: "date", required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // v1/email-access: no self sign-up. Better Auth creates a user only on a passwordless path (a verified code
          // or a Google sign-in) and only for an address with a pending invitation; Google must say the address is
          // verified. The user has no password (no credential account is ever created here).
          before: async (user, ctx) => {
            const how = isPasswordlessPath(ctx?.path);
            if (!ctx?.path) return;
            if (!how || !passwordless) throw refuse();
            const email = normaliseEmail(user.email);
            if (!email || (how === "google" && user.emailVerified !== true)) throw refuse();
            let name = (typeof user.name === "string" ? user.name.trim() : "").slice(0, 200) || email.split("@")[0];
            if (!(await signInEligible(email))) {
              // v1/self-serve: a NEW person only on the explicit sign-up path, "Create your account" then "Continue with
              // Google": this browser must carry a valid, unspent Google sign-up ticket (src/server/self-signup), and
              // Google must have verified the address (checked above). Otherwise: the same refusal as before.
              const signUp = how === "google" && selfSignupEnabled() ? await googleSignUpOf(ctx) : null;
              if (!signUp || isDisposableEmail(email)) throw refuse();
              name = signUp.p.name;
            }
            return { data: { ...user, email, name, emailVerified: true, image: null } };
          },
        },
      },
      session: {
        create: {
          // A session created by a successful second-factor check is MFA-verified; any other session is not.
          // v1/email-access: a passwordless session (code or Google) is made only for an eligible address, and then
          // every pending invitation for it is accepted. It carries no second-factor proof, so the MFA gate still asks.
          before: async (session, ctx) => {
            if (passwordless && isPasswordlessPath(ctx?.path)) {
              const u = await (await auth().$context).internalAdapter.findUserById(session.userId);
              if (!u) throw refuse();
              // v1/self-serve: after "Create your account" with Google, the organisation is created before the first
              // session (a person who already belongs to an organisation simply signs in; nothing is created).
              if (isPasswordlessPath(ctx?.path) === "google" && selfSignupEnabled()) {
                try { await finishGoogleSignUp(ctx, u); } catch (e) {
                  console.error(JSON.stringify({ event: "self_signup_refused", via: "google", error: (e as Error).message?.startsWith("provisioning") ? "provisioning" : e instanceof Error ? e.name : "unknown" }));
                  throw refuse();
                }
              }
              if (!(await signInEligible(u.email))) throw refuse();
              await acceptPendingInvitations(session.userId);
            }
            const proved = !!ctx?.path && SECOND_FACTOR_PATHS.has(ctx.path);
            const now = new Date();
            return { data: { ...session, mfaVerifiedAt: proved ? now : null, reauthenticatedAt: proved ? now : null } };
          },
        },
      },
    },
    ...(methods.google ? {
      // Sign in with Google: openid, email and profile only; the account chooser every time. Redirect URL:
      // `${CLEARLINE_ORIGIN}/api/auth/callback/google` (docs/email-access/SIGN_IN.md).
      socialProviders: {
        google: {
          clientId: process.env.CLEARLINE_GOOGLE_CLIENT_ID!.trim(),
          clientSecret: process.env.CLEARLINE_GOOGLE_CLIENT_SECRET!.trim(),
          disableDefaultScope: true,
          scope: ["openid", "email", "profile"],
          prompt: "select_account" as const,
          includeGrantedScopes: false,
        },
      },
      // An existing user (e.g. with a password) may also use Google, linked only when Google says the address is
      // verified (no provider is "trusted" without that) and only to the same address. Tokens are stored encrypted.
      account: { accountLinking: { enabled: true, trustedProviders: [], allowDifferentEmails: false, updateUserInfoOnLink: false }, encryptOAuthTokens: true },
      // Any failed Google callback (state, code, refused address) comes back to the sign-in page, which shows one
      // neutral message whatever the reason.
      onAPIError: { errorURL: `${origin}/control/sign-in` },
    } : {}),
    // Per-ACCOUNT and per-ADDRESS limits are database-backed in src/server/auth-route.ts. Better Auth's in-memory
    // limiter is kept as a second layer, keyed ONLY on the trusted address; when the address is unknown it is
    // skipped, so unknown clients never share one bucket (which would let anyone lock everyone out).
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": (req) => (knownIp(req) ? { window: 15 * 60, max: 20 } : false),
        // the same budgets as the database limits, so this second layer never refuses earlier than they do
        "/request-password-reset": (req) => (knownIp(req) ? { window: 60 * 60, max: 10 } : false),
        "/two-factor/*": (req) => (knownIp(req) ? { window: 15 * 60, max: 30 } : false),
        "/clearline/passkey/*": (req) => (knownIp(req) ? { window: 15 * 60, max: 30 } : false),
        // v1/email-access: the same budgets as (or wider than) the database limits in src/server/auth-route.ts
        "/email-otp/*": (req) => (knownIp(req) ? { window: 60 * 60, max: 30 } : false),
        "/sign-in/email-otp": (req) => (knownIp(req) ? { window: 15 * 60, max: 40 } : false),
        "/sign-in/social": (req) => (knownIp(req) ? { window: 15 * 60, max: 30 } : false),
        "/callback/*": (req) => (knownIp(req) ? { window: 15 * 60, max: 30 } : false),
        // v1/self-serve: the same as (or wider than) the database limits in src/server/self-signup/signup.ts
        "/clearline/create-account/*": (req) => (knownIp(req) ? { window: 15 * 60, max: 40 } : false),
        "/**": (req, current) => (knownIp(req) ? current : false),
      },
    },
    advanced: {
      cookiePrefix: "clearline",
      useSecureCookies: origin.startsWith("https://"),
      defaultCookieAttributes: { httpOnly: true, sameSite: "strict", path: "/" },
      ipAddress: { ipAddressHeaders: [TRUSTED_IP_HEADER] },
      // v1/email-access: Google returns to the callback by a cross-site top-level navigation, which never carries a
      // SameSite=Strict cookie; only the short-lived OAuth state cookies are Lax (the session cookie stays Strict).
      ...(methods.google ? { cookies: { state: { attributes: { sameSite: "lax" as const } }, oauth_state: { attributes: { sameSite: "lax" as const } } } } : {}),
      // Better Auth skips its origin check under NODE_ENV=test by default; keep it on everywhere (tests = deployment).
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    telemetry: { enabled: false },
    plugins: [
      twoFactor({
        issuer: "Clearline Control",
        // The second-factor challenge after a correct password lasts 5 minutes; "trust this device" is not offered
        // (the auth route strips it), so every sign-in of an enrolled user asks for the second factor.
        twoFactorCookieMaxAge: 5 * 60,
        trustDeviceMaxAge: 60,
        backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: "encrypted" },
        // Consecutive failed second-factor checks per account, across challenges and factors.
        accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 15 * 60 },
        // v1/email-access: a user who signed in without a password (and has none) can set up MFA. The auth route then
        // requires a FRESH sign-in instead (src/server/auth-route.ts); a user with a password still needs it.
        ...(passwordless ? { allowPasswordless: true } : {}),
      }),
      // Email me a sign-in code: 6 digits, 10 minutes, single use, 3 wrong guesses, stored hashed. Only the send
      // (type sign-in) and the sign-in endpoints are reachable (src/server/auth-route.ts); everything else is a 404.
      ...(methods.emailCode ? [emailOTP({
        otpLength: SIGN_IN_CODE_LENGTH,
        expiresIn: SIGN_IN_CODE_MINUTES * 60,
        allowedAttempts: SIGN_IN_CODE_ATTEMPTS,
        storeOTP: "hashed",
        disableSignUp: false, // a new user is created only for a pending invitation (databaseHooks.user.create.before)
        sendVerificationOTP: (data) => sendSignInCode(data),
      })] : []),
      clearlineSecurityPlugin(),
      // v1/self-serve: "Create your account" (CLEARLINE_SELF_SIGNUP=1); absent otherwise, and the route answers 404 too.
      ...(selfSignupFlag() ? [selfSignupPlugin()] : []),
      nextCookies(),
    ],
  });
}

type Auth = ReturnType<typeof build>;
declare global { var __clearlineAuth: Auth | undefined }

export function auth(): Auth {
  return (globalThis.__clearlineAuth ??= build());
}

/** The session behind a request, with what the MFA gate and step-up need. */
export interface SessionInfo {
  principal: Principal;
  sessionId: string;
  createdAt: Date;
  /** The user has a verified second factor: an authenticator app (TOTP) or, v1/self-serve, at least one passkey. */
  mfaEnrolled: boolean;
  /** The user has an authenticator app (TOTP, with its recovery codes). Absent in contexts made by tests: read as mfaEnrolled. */
  totpEnabled?: boolean;
  mfaVerifiedAt: Date | null;
  reauthenticatedAt: Date | null;
}

/** The signed-in session for this request, from the session cookie only. */
export async function currentSession(h?: Headers): Promise<SessionInfo | null> {
  const s = await auth().api.getSession({ headers: h ?? (await nextHeaders()) });
  if (!s) return null;
  if (Date.now() - new Date(s.session.createdAt).getTime() > SESSION_SECONDS * 1000) {
    await database().delete(schema.sessions).where(eq(schema.sessions.id, s.session.id));
    return null;
  }
  const sess = s.session as typeof s.session & { mfaVerifiedAt?: Date | string | null; reauthenticatedAt?: Date | string | null };
  const d = (v: Date | string | null | undefined) => (v ? new Date(v) : null);
  const totpEnabled = (s.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true;
  return {
    principal: { userId: s.user.id, name: s.user.name, email: s.user.email },
    sessionId: s.session.id,
    createdAt: new Date(s.session.createdAt),
    mfaEnrolled: totpEnabled || (await hasPasskey(s.user.id)), // the passkey query only runs without TOTP
    totpEnabled,
    mfaVerifiedAt: d(sess.mfaVerifiedAt),
    reauthenticatedAt: d(sess.reauthenticatedAt),
  };
}

/** Whether the user has registered at least one passkey (a passkey alone is a second factor, v1/self-serve). */
export async function hasPasskey(userId: string): Promise<boolean> {
  return (await database().select({ id: schema.passkeys.id }).from(schema.passkeys).where(eq(schema.passkeys.userId, userId)).limit(1)).length > 0;
}

/** The signed-in user for this request, from the session cookie only. */
export async function currentPrincipal(h?: Headers): Promise<Principal | null> {
  return (await currentSession(h))?.principal ?? null;
}

export async function requirePrincipal(h?: Headers): Promise<Principal> {
  const p = await currentPrincipal(h);
  if (!p) throw new AccessDenied(401, "Sign in to continue.");
  return p;
}

/** Better Auth's cookie name for `name` ("clearline.<name>", "__Secure-" prefixed on https). */
export function authCookieName(name: string): string {
  return `${(process.env.CLEARLINE_ORIGIN ?? "").startsWith("https://") ? "__Secure-" : ""}clearline.${name}`;
}

/** The value of a cookie Better Auth signed (`value.base64(HMAC-SHA256(secret, value))`), or null if unsigned/forged. */
export function readSignedCookie(h: Headers, name: string): string | null {
  const raw = h.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== authCookieName(name)) continue;
    let v: string;
    try { v = decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    const dot = v.lastIndexOf(".");
    if (dot <= 0) return null;
    const value = v.slice(0, dot), sig = Buffer.from(v.slice(dot + 1));
    const want = Buffer.from(createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "").update(value).digest("base64"));
    return sig.length === want.length && timingSafeEqual(sig, want) ? value : null;
  }
  return null;
}

/** The user waiting for a second factor after a correct password (Better Auth's two_factor cookie), if any. */
export async function pendingSecondFactorUser(h: Headers): Promise<string | null> {
  const id = readSignedCookie(h, "two_factor");
  if (!id) return null;
  const v = await (await auth().$context).internalAdapter.findVerificationValue(id);
  if (!v || new Date(v.expiresAt).getTime() <= Date.now()) return null;
  return v.value;
}
