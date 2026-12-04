# Self sign-up: "Create your account" (v1/self-serve, part A)

A company can create its own Clearline organisation from the sign-in page, without an invitation. This is **off by
default**. With `CLEARLINE_SELF_SIGNUP` unset, the sign-in page, every API and every sign-in hook behave exactly as
before: there is no link, `/control/sign-in/create-account` is the not-found page, and both new endpoints answer 404.

## What a visitor sees

1. On **Sign in** (`/control/sign-in`), under the password form: *New to Clearline? Create your account*. Signing in
   is unchanged: an unknown address still gets the neutral "if this address is invited" answer and no account.
2. **Create your account** (`/control/sign-in/create-account`) asks for:
   - their name and their company (the organisation is named after the company);
   - the country (the ISO 3166-1 list, English names);
   - the time zone (the IANA list; filled in from the browser where possible);
   - the base currency: SGD, USD or AED;
   - how they will sign in: **a code e-mailed to them**, **a password**, or **their Google account** (only the ways
     that can work on this deployment are offered);
   - a required tick box with the exact sentence from `src/lib/clearline/legal.ts` (`TERMS_ACCEPTANCE_TEXT`), where
     "Terms" and "Privacy Policy" link to `/terms` and `/privacy` (opening in a new tab).
3. **Code or password**: the page always answers *"Check your e-mail. If this address can be used for a new account, a
   6-digit code is on its way. It works once, for 10 minutes."* The visitor types the code and is signed in.
   - An address that already has an account gets the same answer on screen and an e-mail telling them to sign in
     instead (no code; nothing is created).
4. **Google**: the browser goes to Google's account chooser. On return, a Google-verified address gets its
   organisation; an unverified one comes back to the sign-up page with one plain message.
5. They land on **Get started** of their own organisation, with a short "Your organisation is ready" section, the
   organisation switcher (they are also a Viewer of the shared sample company), and a banner: *Set up two-factor sign-in
   (a passkey or an authenticator app) within N hours… Set up now*. In **Setup**, the first entity's currency and time
   zone start from what they gave at sign-up.
6. Signing in again later (a fresh browser) lands in their own organisation, on Get started until it has its first
   entity. It never lands in the sample company first.

## What is created (one transaction)

`prov_selfserve_signup` (`drizzle/0101_self_signup.sql`, SECURITY DEFINER, EXECUTE for `clearline_provisioning` only,
revoked from PUBLIC), called with the provisioning login once the e-mail is proven:

```
prov_selfserve_signup(p_user_id text, p_email text, p_name text, p_password_hash text, p_company text, p_slug text,
  p_country text, p_timezone text, p_currency text, p_policy_version text, p_accepted_at timestamptz, p_engine_state jsonb)
RETURNS TABLE (org_id uuid, org_slug text, sample_org_id uuid, sample_org_slug text, created_user boolean)
```

- the user (code and password ways; e-mail marked verified, a credential account only for a password). For Google,
  Better Auth creates the user first (Google-verified address only) and the function checks it;
- a new organisation: merchant, data mode `live`, `fictional = false`, named after the company, with its time zone and
  a unique slug (the company name, with a short random suffix when taken), and its empty engine state;
- the person as its **Admin**;
- a `self_serve_orgs` row (owner, country, base currency);
- a `terms_acceptances` row (`POLICY_VERSION`, the time the box was ticked, the pilot clause);
- **Viewer** of the current sample company (finished, not retired, newest). With none, this is skipped and the
  server logs `self_signup_no_sample_company`; the sign-up still completes;
- audit events `organization_created` (via self sign-up), `terms_accepted`, and `member_joined` in the sample company.

The function re-checks everything itself: the caller is the transaction's own user; every field's format; the time
zone exists in PostgreSQL; the acceptance time is recent; the address is not `.invalid`; an existing address is never
taken over; a person who already belongs to any organisation, or already owns a self-serve organisation, is refused.
Pending invitations for the address are then accepted as at a passwordless sign-in.

0101 also adds the four restrictive auditor policies to `terms_acceptances` (0100 gave it an `org_id` but no auditor
policies, which the auditor guard test refuses). The runtime has no grant on that table, so nothing changes in practice.
They are created only when missing, and `tests/control/fixtures/runtime-grants.json` gains those four lines.

## Decisions

- **E-mail is always proven before anything exists.** The code and password ways store only a pending sign-up (a
  Better Auth verification row under a hashed identifier, 30 minutes, the password already hashed) behind a signed,
  `SameSite=Lax`, `/api/auth`-scoped `signup` cookie (the "ticket"). The user, the organisation and the session are
  created only by a correct code. A password cannot sign in before then, because no user exists.
- **Codes** reuse the sign-in code rules: 6 digits, 10 minutes, single use, 3 wrong tries kill it, stored only as an
  HMAC. Every failure gets one generic answer.
- **Google** needs a ticket from the sign-up form in the same browser: without one, Google for an unknown address is
  refused exactly as before (the normal sign-in path is not loosened). Google must have verified the address. A person
  who already has an account just signs in; nothing is created.
- **No enumeration.** For the code and password ways the answer is identical for a new, existing or over-limit address
  and takes at least 1.5 seconds. Field errors never mention accounts.
- **One self-serve organisation per person**, and only for someone who is not yet a member anywhere.
- **On, but no way can work** (no e-mail sender, no Google client, or no provisioning login): treated as off. No link,
  not-found page, 404 endpoints.
- **Passkeys.** The brief suggested Better Auth's passkey plugin. Clearline already has its own reviewed WebAuthn
  second factor (`src/server/webauthn.ts`, table `passkeys`), and the plugin's table would collide with it, so the
  existing one was extended instead (no new table or plugin): a passkey can now be the FIRST and only second factor, for
  everyone (not only self sign-up). The Security page offers it first, with an authenticator app as the alternative.
  Registering the first passkey needs a sign-in or password step-up in the last 10 minutes and marks the session
  MFA-verified. A passkey-only user proves it at each sign-in with a passkey step-up (the gate answers
  `MFA_VERIFICATION_REQUIRED` until then). Their only passkey cannot be removed while MFA is required of them. They have
  no recovery codes, so the Security page suggests adding an authenticator app as a backup.
- **MFA grace.** The person who created a self-serve organisation (its owner, as Admin) may use it for 24 hours after
  the organisation was created without a second factor; after that the usual gate applies. Nobody else gets a grace
  period: an Admin, Approver or Auditor invited into any organisation (a self-serve one included) is held at once, as
  before, and the owner gets no grace in other organisations.
- **Landing.** `/control/home` sends a self-serve owner to their own organisation before the sample company rule.

## Abuse controls

- **Limits** (`auth_rate_events`): 10 sign-up attempts per network per hour (every attempt counts, then 429); 3
  sign-up e-mails per address per hour (over it: the same answer, nothing sent); 30 failed codes per network per 15
  minutes. Per-network limits need a trusted client address (`CLEARLINE_TRUSTED_PROXY_HOPS`), as for sign-in.
- **Disposable addresses** are refused (and their sub-domains) from a committed list:
  `src/server/self-signup/disposable-domains.json`, from the CC0-1.0 list at
  github.com/disposable-email-domains/disposable-email-domains. The file records its source, licence, download date
  and SHA-256. Refresh it with `npm run signup:refresh-disposable` (or `-- --file <blocklist.conf>` from a local copy)
  and commit the result. Common mail providers are never listed.
- **Cloudflare Turnstile** (optional): on only when both `CLEARLINE_TURNSTILE_SITE_KEY` and
  `CLEARLINE_TURNSTILE_SECRET_KEY` are set. The widget's script and frame are allowed by the Content-Security-Policy on
  the sign-up page only, and only then. The server checks every token with Cloudflare's siteverify (through the
  SSRF-safe client; host on `TURNSTILE_POLICY`), for this site's hostname and the `sign-up` action, and fails closed.
  Tests answer siteverify with a fake; the real endpoint is never called from a test.

## Settings

| Variable | Effect |
| --- | --- |
| `CLEARLINE_SELF_SIGNUP=1` | Self sign-up on. Any other value or unset: off. |
| `RESEND_API_KEY` (or `CLEARLINE_EMAIL_SENDER=outbox` locally) | The code and password ways. |
| `CLEARLINE_GOOGLE_CLIENT_ID`, `CLEARLINE_GOOGLE_CLIENT_SECRET` | The Google way. |
| `DATABASE_PROVISIONING_URL` (or the Neon logins) | Required for any way (the organisation is created by the provisioning login). |
| `CLEARLINE_TURNSTILE_SITE_KEY`, `CLEARLINE_TURNSTILE_SECRET_KEY` | Turnstile, only when both are set. |

## Where it lives

- `src/lib/clearline/self-signup/config.ts` (on/off, ways, Turnstile), `countries.ts` (choices)
- `src/server/self-signup/signup.ts` (the endpoints `POST /api/auth/clearline/create-account/start` and `/verify`, the
  pending sign-up, the e-mails, completion), `disposable.ts`, `turnstile.ts`, `org.ts` (landing, prefill)
- `src/server/auth.ts` (the Google hooks), `src/server/auth-route.ts` (allow-list, organisation cookie),
  `src/server/mfa-gate.ts` (grace), `src/server/auth-plugin.ts` (passkey first), `src/middleware.ts` (CSP)
- `src/app/control/sign-in/create-account/page.tsx`, `src/components/control/create-account.tsx`
- Tests: `tests/control/self-signup.test.ts`, `tests/control/self-signup-off.test.ts`,
  `tests/self-serve/sign-up-unit.test.ts`, `tests/e2e-onboarding/self-signup.spec.ts`,
  `tests/e2e-control/self-signup-off.spec.ts`, and the design gate (`CLEARLINE_SELF_SIGNUP=1` with `CLEARLINE_SCREENS=1`).

## Not in this part

Workspace limits, usage, inactivity clean-up, the operator's sign-ups table, the Terms and Privacy pages and the
footer are other parts of v1/self-serve.
