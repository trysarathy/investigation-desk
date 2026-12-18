# Later

Ideas outside the wedge (stablecoin receipts → reconciled → evidence for the close). None of these is being built. Each is listed so that it is not lost and does not creep into the product.

| Idea | Why not now |
|---|---|
| Cost basis and tax lots | Out of the wedge (v3 "do not build"). It is also a tax conclusion we must not make. |
| DeFi and NFT activity | Out of the wedge |
| Payouts, sending money, custody | Clearline never holds, moves or sends money or tokens |
| ERP connectors (NetSuite, SAP) | Out of the wedge. Xero first, then QuickBooks Online. |
| More chains (Base, Arbitrum, Polygon, BSC) for merchant receipts | Only after the replay benchmark covers the current three. Each chain needs its own finality and fixtures. |
| Probability-style confidence (%) | Not until it is calibrated on labelled real data (`docs/MATCHING_EVALS.md`). High / Medium / Low with reasons until then. |
| Automatic tolerance tuning | Matching stays deterministic and rule-based (D4) |
| ⌘/Ctrl+Z undo on a single exception page (spec §3 WOW 4) | Its actions (note, evidence, resolution proposal) are append-only audit records; undoing them would mean deleting history. Undo is built for the inbox bulk re-assign (B23). A proposal can already be superseded by a new version. |
| Tenant Admin grants and revokes Auditor access from the Evidence page (spec §3 WOW 5, §10 screen 9) | Needs a migration letting the app role insert `auditor_grants` / Auditor memberships and set `revoked_at`, with RLS limited to an unscoped Admin of the organisation and the 90-day cap kept. Approval-only security change, own PR. Until then the Evidence page lists grants and support grants them with `grant-auditor` (B27). |
| Optional wallet ownership verification on Connect (spec §10 screen 7) | Needs a signed-message check per network; Clearline reads addresses only today (B29). |
| Replay demo on a real public address's transfers (spec §10 screen 11, §11 public replay set) | Needs founder decision F4 (which address) and a chain data provider (Dune / Etherscan) reachable from the server. The address is already a config value, `CLEARLINE_REPLAY_ADDRESS`, validated like onboarding wallets; until the reader is built the tour runs on the synthetic month and its banner says so (B31). |
| "Run on my data" (First close) on the public customer preview | `/api/clearline/first-close/own` makes chain reads for whoever calls it; it needs a per-visitor rate limit before a public preview serves it (B33). It works on deployments where `/clearline` is the full app. |
| First close (paste wallets → detect → live run) inside the signed-in pilot app (spec §3 WOW 1) | Today it lives on the public console (`/clearline/first-close`), which a pilot deployment does not serve (B35). Inside the pilot it needs a `/control` route using the signed-in session, entity scope and a rate limit for the chain reads. A signed-up pilot customer adds wallets in Setup and uploads files today. |
| Visual regression snapshots (spec §12: light/dark at 1440/390) | Cut for Sunday (18 Dec 14:05 SGT). Screenshot baselines made in this build container would not match the CI runner's fonts and Chromium build, so they would fail or flake on every PR. What covers the same risk today: palette lint, contrast tests, colour-blind palette snapshots (`tests/palette-cvd.test.ts`), axe + no-overflow at 1280/390 on every merchant page, forced colours. To do: generate baselines inside the CI job (`--update-snapshots` on a labelled run), commit them from there, then gate. |
| Find why a soft navigation from `/payments` to `/payments/[id]` sometimes fetches the page (RSC 200) but never commits, in CI only | The test no longer fails on it (18 Dec 06:2x UTC, in #340 and merged up to #344): it waits on the URL for 10 s and, if the click did not navigate, opens the asserted link target directly and records a `soft-navigation` annotation in the report. Root cause still open: could be a real "click does nothing" for a user; check the annotation in CI reports and reproduce with a trace. |
