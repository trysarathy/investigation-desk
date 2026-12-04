# Terms of Use and Privacy Policy pages (v1/self-serve part 4)

**Status: DRAFT, pending legal review.** Both pages say so at the top and in their page title. Nothing on them is a
compliance claim; they cite no law. Gaps the founder must fill in are shown on the page as
"[… : to be completed]".

## Where they are

| What | Where |
|---|---|
| Paths and version | `src/lib/clearline/legal.ts`: `TERMS_PATH` `/terms`, `PRIVACY_PATH` `/privacy`, `POLICY_VERSION` (shown on both pages) |
| Terms of Use | `src/app/(legal)/terms/page.tsx` |
| Privacy Policy | `src/app/(legal)/privacy/page.tsx` |
| Shared frame (Control header band, theme toggle, draft notice, version, links) | `src/components/legal/LegalDocument.tsx`, `legal.module.css` |
| Public access | `src/middleware.ts`: `LEGAL_PAGE_PATHS`. A Control (pilot) deployment serves them to anyone, no sign-in, with or without `CLEARLINE_SELF_SIGNUP`, with the Control theme and the usual nonce CSP. Every other deployment answers 404 for them, as for `/control`. |
| Footer links | `src/components/control/LegalFooter.tsx`, rendered once by the Control root layout `src/app/control/layout.tsx`, so it sits under every Control screen: sign-in and the other signed-out screens, the Control app, the merchant workspace, the platform console, Security. The sign-in page itself is not edited. |
| The switch for the footer | `src/server/legal-links.ts` `legalLinksShown()` |

## Decision: footer links only with self sign-up on

The founder asked to link the pages "from sign-up and the footer", and also that with `CLEARLINE_SELF_SIGNUP` unset
the app looks exactly as today. So the footer links ("Terms (draft)", "Privacy (draft)") show **only when
`CLEARLINE_SELF_SIGNUP=1`**; with it unset, the footer renders nothing and every screen is unchanged. The pages
themselves are always reachable on a Control deployment, so a link sent by e-mail or from the sign-up form always works.
To show the links everywhere, make `legalLinksShown()` return `true`; it is the only switch.

## Before the text is final (founder and lawyer)

1. Filled in (2026-12-05-draft): contact e-mail (aashmiin@gmail.com), database region (Singapore, AWS ap-southeast-1,
   through Neon); hosting is Vercel. Still to fill in: legal entity name (the registered name of the sole
   proprietorship), registered address, transfer safeguards, liability
   wording, governing law, response time for requests, audit-record retention period.
2. Check the provider list against what production really uses. It names only what the repository shows: **Vercel**
   (hosting; `docs/email-access/SETUP_GUIDE.md`), **Neon** (database, and uploaded files, which on Neon are kept in the
   database by default; `src/server/db/neon-logins.ts`, `src/server/storage/index.ts`), **Resend** (e-mail, only where
   e-mail sending is on), **Google** (only for "Sign in with Google"), **Cloudflare Turnstile** (only where the sign-up
   bot check is on; `docs/self-serve/SIGN_UP.md`). If live chain reads are ever switched on for
   customer data, the chain data hosts (`docs/privacy/RECORDS_OF_PROCESSING.md`, section 3) must be added too.
3. The inactivity rule (warned after 30 days without a sign-in, deleted after 45, only a minimal audit record kept)
   describes the self-serve clean-up job built in part B; keep the two in step.
4. Longer working drafts for the lawyer remain in `docs/legal/*_DRAFT.md`.

**Whenever the text of either page changes, change `POLICY_VERSION`** so a new acceptance can be asked for
(`terms_acceptances`, drizzle/0100).

## Tests

- `tests/self-serve/legal-pages.test.ts` (unit): both pages marked draft (top and title), version shown, placeholders
  instead of invented facts, no law cited, only the providers above; the gate serves `/terms` and `/privacy` on a pilot
  deployment without a session (no redirect to sign-in) and 404s elsewhere; the footer switch.
- `tests/e2e-merchant/legal.spec.ts` (merchant browser suite, desktop and 390 px): both pages signed out, light and dark,
  no overflow, no axe violation; the footer links absent without the flag and present with
  `CLEARLINE_SELF_SIGNUP=1` (run the suite with it set; `tests/e2e-merchant/env.ts` passes it to the server).
- `tests/e2e-merchant/screens.spec.ts`: with `CLEARLINE_SELF_SIGNUP=1` the design gate also checks `/terms` and
  `/privacy`, and every screen carries the footer.
