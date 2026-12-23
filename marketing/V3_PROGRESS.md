# Website v3 progress

Approved design: `docs/design/website-v3/` on `design/website-v3-mockup`. Base for every PR: `release/clearline-site-v2-20261113`.

| # | Item | Branch | PR | State |
|---|---|---|---|---|
| 1 | Tokens, fonts, Header, Footer | `site/v3-tokens-header` | #452 | open, ready for review |
| 2 | Homepage as the mockup | `site/v3-home` | #454 | open, ready for review, built on #452 |
| 3 | Work-email box and app links | | | wired in item 2 (box links to sign-up, typed email not sent); item 3 adds link tests after 2 merges |
| 4a | Restyle security, privacy, contact (390 px) | `site/v3-pages` | (this PR) | open, built on #454 |
| 4b | Restyle developers and about | | | next |
| 4c | Retire v2 pages (platform, connect, control, use-cases, trial, onchain, replay) to redirects; 390 px sweep | | | after 4b |
| 5 | App sign-in screens (v1/integrated) | | | after 1–4 merge |

## Facts found (22 Dec)
- App sign-up is `/control/sign-in/create-account` (exists while `CLEARLINE_SELF_SIGNUP=1`; answered 200 on 22 Dec). It does not read an email query parameter, so the work-email box will only link.
- Public demo is `/control/demo` (P1, #420).
- `marketing/package.json` has no `lint` script; checks are `npm test`, `npm run typecheck`, `npm run build` (as in `marketing-checks.yml`).

## Log
- 22 Dec 17:2x SGT run 1: opened item 1. Old pages keep their v2 bodies until item 4, so the site looks mixed (new header/footer, old blue pages) until then.
- 22 Dec 18:2x SGT run 2: #452 green, clean, no review comments. Opened item 2 (homepage) on top of #452; its base is the release branch, so it shows #452's commits until #452 merges.
- 22 Dec 19:2x SGT run 3: #452 and #454 green, clean, no review comments (code review runs overnight). Opened item 4a on top of #454 (stacked because #454 changed the main-CTA test line). Found and fixed: privacy said "processed by Formspree" while contact showed no form, because FORM_ENABLED was read from a "use client" module; it now lives in lib/site.ts with a test.
