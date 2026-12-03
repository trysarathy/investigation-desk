# v1/email-access: plan

Goal: anyone the founder invites signs in to app.clearlineconnect.org with their own email ("Sign in with Google" or
"Email me a sign-in code") and sees both a fictional sample company and the live workspace with one login.

| Part | What | Migration |
|---|---|---|
| foundation | data_mode 'sample_company' ("Sample · fictional data"), shared labels | 0095 |
| A | passwordless sign-in: Google OAuth + 6-digit email code (Resend), invite-only, neutral answers, MFA kept, env-gated; invitations emailed once Resend is set | 0096 |
| C | invitations to several organisations (role each, default Viewer), landing note in the sample company, organisation switcher in the header | 0097 |
| B | sample company from /control/platform (one click), fictional 30-day world through the normal services, isolated, reset | 0098 |

Rules: additive migrations only; no demo-only code in production (production-build gate); no real chain, Google or
Resend calls in tests; no secrets; nothing that costs money; no accounts created for the founder.
