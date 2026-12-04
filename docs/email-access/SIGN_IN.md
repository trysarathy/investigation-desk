# Signing in without a password (v1/email-access, Part A)

Invited people can sign in to Clearline Control in three ways:

1. **Sign in with Google**, when the deployment has a Google OAuth client.
2. **Email me a sign-in code**, when the deployment can send e-mail (Resend).
3. **Email and password**, exactly as before. Nothing about password sign-in changed.

Each passwordless method is switched on by its settings and hidden when they are missing. With none of them set,
the sign-in page and the API are the same as before Part A.

## It is invite-only

Nobody can sign up here. (v1/self-serve: where a deployment turns self sign-up on, "Create your account" is a separate,
explicit page with its own checks; signing in stays exactly as described here. See `docs/self-serve/SIGN_UP.md`.)
An address may sign in without a password only when the database says so
(`prov_signin_eligible`, migration `0096_passwordless_sign_in.sql`):

- the address has a pending, unexpired invitation, or
- a user with that address has an active membership, or
- the address belongs to an active platform operator.

Addresses ending in `.invalid` (the sample company's fictional people) never sign in this way.

The check runs before a code is sent, again before Better Auth creates a user, and again before every passwordless
session (`src/server/auth.ts`, database hooks). A person whose membership was revoked cannot sign in with a code or
with Google, even with a Google account that was linked before.

After a passwordless sign-in, every pending invitation for that address is accepted
(`prov_accept_pending_invitations`): the membership is created with the invited role and an `invitation_accepted`
audit event is written with `via: "passwordless_sign_in"`. The function refuses to act for anyone except the user
signed in for that transaction.

Both functions run as the provisioning role, so **passwordless sign-in needs `DATABASE_PROVISIONING_URL`**. Without
it, every passwordless attempt is refused (with the same neutral answers as below) and an
`passwordless_eligibility_unavailable` event is logged.

## What people see

The answers never reveal whether an address has an account:

- After "Send me a code", always: *If this address is invited to Clearline, a code is on its way. It works once, for
  10 minutes.* The server answers no faster for an unknown address than for an invited one (a fixed floor of 1.5
  seconds; the e-mail itself is sent after the answer).
- A wrong, expired, used or uninvited code: *That code did not work. It may be wrong, expired or already used. Ask for
  a new code and try again.*
- Google refused (uninvited address, unverified Google e-mail, a revoked person): *We couldn't sign you in with that
  Google account. If you were invited, use the Google account for the address the invitation was sent to.*

## The sign-in code

- 6 digits, valid for 10 minutes, works once. Stored hashed (Better Auth `emailOTP`, `storeOTP: "hashed"`).
- 3 wrong tries kill the code; a new one must be requested.
- Sent from `no-reply@clearlineconnect.org` through Resend. The e-mail holds the code, its lifetime and a warning;
  no link.
- Only "send a sign-in code" and "sign in with a code" are reachable. Better Auth's other code endpoints (e-mail
  verification, password reset by code, change e-mail) are not routed (`src/server/auth-route.ts`).

## Sign in with Google

- Scopes `openid email profile` only; Google always shows its account chooser (`prompt=select_account`).
- Only a Google address Google says is verified is accepted.
- A Google account is linked to an existing Clearline user only when the Clearline address is verified and is the
  same address. Users created by an invitation or by an admin are verified.
- After Google, the browser lands on `/control/sign-in/continue`, which moves on to `/control/home` with a same-site
  navigation (the session cookie is `SameSite=Strict` and is not sent on the redirect back from Google).
- OAuth tokens are stored encrypted. Clearline does not call any Google API after sign-in.

## Rate limits

Counted in the database (`auth_rate_events`), per address and per network:

| What | Per address | Per network |
| --- | --- | --- |
| Codes sent | 5 an hour (over it: the same neutral answer, no e-mail) | 20 an hour |
| Codes tried | 10 every 15 minutes | 30 every 15 minutes |
| Google sign-ins started | | 30 every 15 minutes |

Better Auth's own limits on these paths stay on as well.

## MFA stays mandatory

A passwordless session carries no second-factor proof. Admins, Approvers and Auditors are still sent to the Security
page first: they must set up an authenticator app (and later confirm with it) before anything else, exactly as after a
password sign-in. Someone with no password sets up the app without being asked for one, but only within 10 minutes
of signing in; otherwise they are asked to sign in again first.

## Invitations

When Resend is configured, invitations are e-mailed automatically. The person sending the invitation still sees the
one-time link once ("Emailed to … You can also copy the link: it is shown only once."). When passwordless sign-in is
on, the invitation e-mail also says the person can sign in with the methods that are on, with no password.

## Settings

| Variable | What it does |
| --- | --- |
| `RESEND_API_KEY` | Turns on "Email me a sign-in code" and e-mailed invitations (Resend). Secret. |
| `CLEARLINE_EMAIL_FROM` | Optional sender; default `Clearline <no-reply@clearlineconnect.org>`. |
| `CLEARLINE_EMAIL_SENDER=outbox` | Local and tests only: e-mails go to the `email_outbox` table instead of Resend. |
| `CLEARLINE_GOOGLE_CLIENT_ID` | With the secret, turns on "Sign in with Google". |
| `CLEARLINE_GOOGLE_CLIENT_SECRET` | Google OAuth client secret. Secret. |
| `DATABASE_PROVISIONING_URL` | Required for either passwordless method (eligibility and invitation acceptance). |

Google OAuth client (type "Web application"), authorised redirect URI:

```
https://app.clearlineconnect.org/api/auth/callback/google
```

(For another origin: `<CLEARLINE_ORIGIN>/api/auth/callback/google`.)

The Content Security Policy needs no change: the page talks only to its own origin, and Google is reached by a
top-level navigation.

## Not done

- People who signed in without a password and have no MFA cannot confirm a sensitive action with their password
  (they have none). Roles that can make such changes must set up MFA anyway.
- A user whose address is not verified (created outside the invitation flow) who signs in with a code has their
  e-mail confirmed by that sign-in; Better Auth then removes any unproven linked sign-in accounts for that user.
- The browser suites run with Google off: "Sign in with Google" would match their `Sign in` button by name. Google is
  covered by the control tests with a fake Google token endpoint (no network).
