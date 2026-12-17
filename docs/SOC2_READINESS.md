# SOC 2 readiness: where Clearline stands

Status: platform plan E5, written 7 December 2026 from the repository as it is on `v1/integrated` plus the open
platform PRs (named where they matter). **This is not a SOC 2 report, not an audit and not a readiness assessment by
an auditor.** Clearline has no SOC 2 report. It is an engineer's honest map, so the founder can see the gap and decide
what to spend. Anything that costs money (an auditor, a compliance platform, a penetration test, paid tooling) is
marked **£** and needs the founder's approval first; none has been bought.

## What SOC 2 asks for, in one paragraph

An independent CPA firm checks a company's controls against the AICPA Trust Services Criteria. A **Type I** report
says the controls are designed well on one date. A **Type II** report says they also worked over a period (usually 3
to 12 months), with evidence for each period. Security (the Common Criteria, CC1 to CC9) is always in scope;
Availability, Confidentiality, Processing Integrity and Privacy are optional. Most of a SOC 2 is **company process**
(policies, people, vendors, risk reviews, evidence collection), not code. The code can make some controls easy to
prove; it cannot stand in for the rest.

Proposed scope for a first report: **Security + Availability + Confidentiality.** Processing Integrity would suit a
reconciliation product later; Privacy is better covered by the privacy programme first.

## How to read the table

- **Built**: the control exists in the code or the repository, and a test or a recorded run shows it working.
- **Partly**: some of it exists; the gap says what is missing.
- **Gap**: nothing yet.
- **Host**: run by Vercel or Neon; we rely on their own SOC 2 reports (to be collected).

## Common Criteria (Security)

| Criteria | What exists today | Status | Gap and next step |
|---|---|---|---|
| CC1 Control environment (governance, people, conduct) | Nothing written for people: no code of conduct, no security roles, no background checks or training records. One founder. | Gap | Write the people policies (conduct, acceptable use, security training); name a security owner; keep training records. |
| CC2 Communication and information | Public security page and SECURITY.md (PR E4); the draft Privacy Policy and Terms (`src/app/(legal)/privacy/page.tsx`); runbooks under `docs/runbooks/`. | Partly | A written information security policy; a way for customers to see changes and incidents (the status page exists behind a flag: `src/server/ops/status.ts`). |
| CC3 Risk assessment | Threat models (`docs/security/SECURITY_THREAT_MODEL_RC7.md`); a self-assessment against OWASP ASVS Level 2 (`docs/security/ASVS_L2.md`). | Partly | A yearly risk register covering the business (vendors, people, fraud), not only the code, with owners and dates. |
| CC4 Monitoring of controls | CI on every pull request (`.github/workflows/ci.yml`, `.github/workflows/security.yml`: dependency audit, secret scan, security headers). Health checks and alerts (`src/server/ops/monitor.ts`, `src/server/ops/alerts.ts`). | Partly | A schedule of control checks with evidence kept for each period (Type II needs this); a yearly independent penetration test **£**. |
| CC5 Control activities (policies turned into practice) | Most technical controls are written down next to the code (`docs/security/`). | Partly | Policies that say who does what and how often (access reviews, key rotation, backups), each linked to its evidence. |
| CC6.1 Logical access: who can sign in | Second factor required for Admins and Approvers (`src/server/mfa-gate.ts`); sign-in limits (`src/server/rate-limit.ts`); 8-hour sessions (`src/server/auth.ts`); row-level security per organisation (`drizzle/`). Single sign-on is an interface only (PR E3). | Built | SSO when a customer needs it; the same rules for Clearline's own admin access to Vercel, Neon and GitHub (second factor on every account, written down). |
| CC6.2–6.3 Access granted, changed and removed | Invitations, roles and removal in the app (`src/server/org-admin.ts`); quarterly access review export (`src/server/access-review.ts`); the preparer cannot approve (maker-checker; PR E1 adds it for match reviews). | Built | Run the access review each quarter and keep the signed export; the same for the team's access to hosting and GitHub. |
| CC6.6–6.7 Boundaries and data in transit | HTTPS only; exact-origin checks on every write (`src/server/http.ts`; a test over every route in PR E1); Content-Security-Policy with nonces (`src/middleware.ts`). | Built | (Host) TLS settings at Vercel, covered by Vercel's report. |
| CC6.1 / C1 Encryption at rest | Per-organisation data keys for addresses and references (`src/server/crypto/`, `docs/security/ENCRYPTION_V1.md`); uploads encrypted (`src/server/storage/local.ts`); accounting tokens sealed (moved under the org key in PR C2a). Database storage encryption by Neon. | Built | Move keys to a managed KMS **£** (today `CLEARLINE_KMS_KEYS` is an environment variable); rotate on a schedule (`docs/runbooks/KEY_ROTATION.md` exists). |
| CC6.8 Malicious software | Uploads are parsed text only, size-capped, never executed (`docs/security/UPLOADS_HARDENING_V1.md`). | Built | A scanning service only if binary uploads are added **£**. Endpoint protection on the founder's laptop (policy plus evidence). |
| CC7.1–7.2 Detect changes and anomalies | Hash-chained audit log for every workspace action (`src/lib/clearline/integrity/audit-chain.ts`) with an export that re-checks the chain (PR E2); structured logs with secrets scrubbed (`src/server/ops/log.ts`, `src/server/ops/scrub.ts`). | Partly | Central log retention and alerting on security events (failed sign-ins, admin changes) with someone on call. |
| CC7.3–7.5 Incident response and recovery | `docs/runbooks/INCIDENT_RESPONSE.md`, `docs/runbooks/KEY_COMPROMISE.md`, `docs/runbooks/RESTORE.md` (rehearsed locally: `docs/ops/RESTORE_DRILL.md`). | Partly | A tabletop exercise once a year with notes kept; a restore drill on the real hosting (never done there yet). |
| CC8.1 Change management | Every change is a pull request to `v1/integrated` with tests and a build; nothing is pushed to `main` directly; migrations go through PRs (`drizzle/`). | Partly | Branch protection with a required reviewer who is not the author (today one person writes and merges); keep the PR history as evidence. |
| CC9.1 Business disruption | Backups and restore are described (`docs/ops/BACKUPS.md`). | Partly | A written continuity plan (what happens if the founder is unavailable, if Vercel or Neon is down). |
| CC9.2 Vendors | The providers are listed in the Privacy Policy (draft). | Gap | A vendor register with each vendor's SOC 2 report or equivalent (Vercel, Neon, Resend, Google), reviewed once a year; data processing agreements signed. |

## Availability (A1) and Confidentiality (C1)

| Criteria | What exists today | Status | Gap and next step |
|---|---|---|---|
| A1.1 Capacity and monitoring | Health and readiness checks (`src/server/ops/health.ts`); performance notes (`docs/perf/`). | Partly | Uptime targets written down; external uptime monitoring with history kept. |
| A1.2 Backups | Neon point-in-time recovery (Host); `docs/ops/BACKUPS.md`. | Host | Confirm the retention period on the plan in use and record it. |
| A1.3 Recovery tested | Local restore drill only (`docs/ops/RESTORE_DRILL.md`). | Partly | A restore drill on the real hosting each year, with the record kept. |
| C1.1 Confidential data identified and protected | Records of processing (`docs/privacy/RECORDS_OF_PROCESSING.md`); app-level encryption of addresses and references. | Built | A data classification policy that names these categories. |
| C1.2 Disposal | Retention and deletion jobs (`src/server/privacy/retention.ts`, `src/server/upload-retention.ts`, `src/server/merchant-deletion.ts`). | Built | Write the retention schedule as a policy; keep deletion logs as evidence. |

## What the code cannot give (and what it costs)

1. **Policies and records.** About 12 to 15 short policies (information security, access control, change
   management, incident response, business continuity, vendor management, data classification and retention,
   acceptable use, risk assessment, people). These can be drafted from this repository; the founder must adopt them.
2. **Evidence over time.** A Type II needs each control to have worked through the period: quarterly access reviews,
   restore drills, vendor reviews, training. A compliance platform can collect this automatically **£**; a shared
   folder with a checklist also works for a team this size.
3. **An independent penetration test** **£**, usually expected before or during the first report.
4. **The auditor** **£**: a CPA firm for a Type I first, then a Type II after a 3 to 6 month observation period.
5. **Vendor reports.** Vercel's and Neon's own SOC 2 reports, requested under NDA and kept on file.

## Suggested order (no money spent until the founder says so)

1. Write and adopt the policies (free; drafts can come from this repository).
2. Second factor on every company account (GitHub, Vercel, Neon, Google), written down with screenshots.
3. Branch protection with a second reviewer for `main`; keep using PRs for every change.
4. Start the evidence calendar now: a quarterly access review (the export exists), a yearly restore drill, a vendor review.
5. Collect Vercel's and Neon's SOC 2 reports.
6. Then decide on **£** items: a compliance platform, a penetration test, the auditor for a Type I.
