# Website v3 progress

Approved design: `docs/design/website-v3/` on `design/website-v3-mockup`. Base for every PR: `release/clearline-site-v2-20261113`.

| # | Item | Branch | PR | State |
|---|---|---|---|---|
| 1 | Tokens, fonts, Header, Footer | `site/v3-tokens-header` | #452 | open, ready for review |
| 2 | Homepage as the mockup | `site/v3-home` | #454 | open, ready for review, built on #452 |
| 3 | Work-email box and app links | | | wired in item 2 (box links to sign-up, typed email not sent); item 3 adds link tests after 2 merges |
| 4a | Restyle security, privacy, contact (390 px) | `site/v3-pages` | #456 | open, ready for review, built on #454 |
| 4b | Developers (real /v1 API) and about in the v3 look | `site/v3-dev-about` | #458 | open, ready for review, built on #456 |
| 4c | Retire v2 pages (platform, connect, control, use-cases, trial, onchain, replay) to redirects; 390 px sweep | `site/v3-retire-v2` | #461 | open, ready for review, built on #458 |
| 4d | Share card and favicon in the v3 palette; delete the v2 code nothing uses (Shared, Status, Tables, InvestigationView, sample.ts, cases.ts, PRODUCT_DEMO_URL links) and the tests that only guarded it | `site/v3-cleanup` | (this PR) | open, built on #461 |
| 4e | Remove the v2 tokens (tokens.css, v2 parts of globals.css) and their tests; DESIGN_SYSTEM.md note | | | next, after the stack starts merging |
| 5 | App sign-in screens (v1/integrated) | | | after 1–4 merge |

## Facts found (22 Dec)
- App sign-up is `/control/sign-in/create-account` (exists while `CLEARLINE_SELF_SIGNUP=1`; answered 200 on 22 Dec). It does not read an email query parameter, so the work-email box will only link.
- Public demo is `/control/demo` (P1, #420).
- `marketing/package.json` has no `lint` script; checks are `npm test`, `npm run typecheck`, `npm run build` (as in `marketing-checks.yml`).

## Log
- 22 Dec 17:2x SGT run 1: opened item 1. Old pages keep their v2 bodies until item 4, so the site looks mixed (new header/footer, old blue pages) until then.
- 22 Dec 18:2x SGT run 2: #452 green, clean, no review comments. Opened item 2 (homepage) on top of #452; its base is the release branch, so it shows #452's commits until #452 merges.
- 22 Dec 19:2x SGT run 3: #452 and #454 green, clean, no review comments (code review runs overnight). Opened item 4a on top of #454 (stacked because #454 changed the main-CTA test line). Found and fixed: privacy said "processed by Formspree" while contact showed no form, because FORM_ENABLED was read from a "use client" module; it now lives in lib/site.ts with a test.
- 22 Dec 20:2x SGT run 4: #452, #454, #456 green, clean, no review comments. Opened item 4b on top of #456. /developers described the v2 sandbox payments engine (another product, on the customer-trial host); it now documents the app's real read-only API (`/api/control/v1` transfers, matches, exceptions, signed webhooks, from v1/integrated `src/lib/clearline/api-v1`), with what is not built. Tests that locked the v2 engine copy on /developers were replaced by one for the real API. Found: the homepage code sample (from the mockup) shows `confidence: 0.98`, but the real API returns high / medium / low; left as the mockup, flagged for Aashmiin.
- 22 Dec 21:2x SGT run 5: #452, #454, #456, #458 green, clean, no review comments (code review runs 02:47 SGT; the hourly merge waits for it). Opened item 4c on top of #458: the seven v2 pages now send visitors to the matching homepage section with a meta refresh (the site is a static export, so no server redirects), are noindex and out of the sitemap; privacy no longer links to /trial#historical. 390 px sweep: no horizontal scroll on any page, nav collapses to Menu, focus ring amber 2px. Tests that locked v2 page copy (engine CHANGE 2/3/5 on control, use-cases, onchain; trial wording) were removed with the pages.
- 22 Dec 22:2x SGT run 6: #452–#461 green, clean, no review comments (code review 02:47 SGT). Found the share card (opengraph-image) and favicon still v2 midnight and blue, so links shared on LinkedIn or Slack showed the old look and old headline ("Every payment. One clear answer.", "Fictional-data sandbox"). Opened item 4d on top of #461: both now black, warm white and amber with the v3 headline; six v2 files nothing imported deleted; tests that only guarded them replaced (site-wide checks kept). Not stacking further until the stack starts merging.
- 22 Dec 23:2x SGT run 7: #452–#463 all green, mergeable, no review comments (code review 02:47 SGT, nothing merged yet). No new PR: the stack is six deep and item 4e and item 3's link tests wait for merges. Checked the built top of stack (#463) at 1440 and 390 px on /, security, privacy, contact, developers, about, 404: no blue/green/purple computed colour, no gradient, no shadow, no horizontal scroll; no price, "free" or "trusted by" text.
- 23 Dec 00:2x SGT run 8: no change since run 7 (same head shas, all six green and mergeable, no review comments, nothing merged). No new PR; waiting for the 02:47 SGT code review and the hourly merge.
- 23 Dec 10:2x SGT run 9: all six PRs (#452–#463) still green and mergeable, same head shas, nothing merged. No CODE REVIEW comment on any open PR in the repo (site or app), so the 02:47 SGT code review did not run and the merge gate has nothing to read. Found: the **clearline-marketing** Vercel project has cancelled every release-branch commit since 13 Nov with "Canceled by Ignored Build Step" (last production deploy `82e1733`, 13 Nov), so merging the stack will not update the live site. I changed no setting; the exact steps for Aashmiin are in #452's description. No new PR.
- 23 Dec 11:2x SGT run 10: all six PRs (#452–#463) still green and mergeable, same head shas, nothing merged. **Real cause found:** the hourly auto-merge task ("Clearline PR auto-merge") only looks at open PRs whose base is `v1/integrated` (its prompt, step 2). Every site PR's base is `release/clearline-site-v2-20261113`, so it will never merge them, with or without code review. (The v4 PRs it merged overnight had no CODE REVIEW comment either, so code review is not the gate.) I changed neither task. Aashmiin decides: merge #452 → #463 in order herself, or add the release branch to the auto-merge task. No new PR until the stack moves.
