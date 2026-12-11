# Security at Clearline

Status: platform plan E4. Clearline is a **pilot**. This file says what is in place, where it is in the code, and what
is **not** in place. The public page `/security` (`src/app/(legal)/security/page.tsx`) says the same in plain words;
change both together. Nothing here is a certification, an audit or a compliance claim.

## Report a vulnerability

Email **aashmiin@gmail.com** (the address the Privacy Policy gives) with what you found, how to reproduce it and what
it affects. Use your own account or a sample workspace; do not access or change other people's data; give us a fair
chance to fix it before telling anyone else. There is no bug bounty programme and no promised response time yet.

## What is in place, and where

| Statement on /security | Where it is enforced | Proved by |
|---|---|---|
| Admins and Approvers must use a second factor; an Admin can require it for everyone | `src/server/mfa-gate.ts`, `org_security_settings` | `tests/control/login-security.test.ts`, `docs/security/LOGIN_SECURITY_V1.md` |
| Sensitive security changes need a step-up within 10 minutes | `freshlyAuthenticated` (`src/server/account-security.ts`) | `docs/security/LOGIN_SECURITY_V1.md` |
| Failed sign-ins limited per account and per address | `src/server/rate-limit.ts`, `src/server/signin-limit.ts` | `tests/control/login-security.test.ts`, `tests/control/auth.test.ts` |
| Session at most 8 hours; cookie HttpOnly, SameSite=Strict, Secure on HTTPS | `SESSION_SECONDS`, `advanced` settings in `src/server/auth.ts` | `tests/control/auth.test.ts`; E3 `tests/control/session-hardening.test.ts` |
| Every write must come from Clearline's own origin | `sameOriginOrNull` (`src/server/http.ts`) in every write wrapper | `tests/security/route-guards.test.ts` (E1); E3 walks every write route |
| Organisations kept apart by row-level security | `drizzle/*.sql` RLS policies; the app connects as a non-owner role | `tests/control/entity-scope.test.ts`, `tests/control/auditor.test.ts` |
| Roles checked on the server; Auditors read-only | `src/server/authz.ts`, `docs/security/AUDITOR_ROLE_V1.md` | `tests/control/auditor.test.ts`, `tests/control/access-review.test.ts` |
| The preparer cannot approve | maker-checker checks in the services and the database | `tests/control/api.test.ts`, `tests/control/accounting.test.ts`; E1 `match-self-review.test.ts` |
| Addresses and references encrypted with a key per organisation | `src/server/crypto/` (`cipherFor`), `docs/security/ENCRYPTION_V1.md` | `tests/control/field-encryption.test.ts` |
| Accounting tokens stored encrypted | `src/server/ledger-connect.ts` (C2 moves them under the org key) | `tests/control/ledger-connect.test.ts` |
| Hash-chained audit log | `audit_events` chain, `audit_chain_verify`, `src/lib/clearline/integrity/audit-chain.ts` | `tests/control/ledger-grade.test.ts` |
| Signed evidence and month-end packs | `src/server/integrity/pack.ts` (Ed25519), `scripts/verify-pack.mjs` | `tests/control/ledger-grade.test.ts`, `tests/control/month-end-pack.test.ts` |
| Hosting: Vercel; database Neon PostgreSQL in Singapore | deployment (outside the repository) | Privacy Policy (draft) |

Uploads: `docs/security/UPLOADS_HARDENING_V1.md`. Threat model: `docs/security/SECURITY_THREAT_MODEL_RC7.md`. A
requirement-by-requirement self-assessment: `docs/security/ASVS_L2.md`.

## Not in place yet (said plainly)

- **No SOC 2 report, no ISO 27001 certificate.** `docs/SOC2_READINESS.md` (E5) lists the gaps. No auditor engaged.
- **No independent penetration test.** The ASVS map is our own self-assessment; no third party has reviewed it.
- **No single sign-on.** `src/server/sso.ts` (E3) is only an interface; no provider is configured.
- **No bug bounty**, and no promised response time for reports.
- Hosting controls (backups, TLS termination, WAF, patching) belong to Vercel and Neon and are not described here
  beyond what their own documents say.
