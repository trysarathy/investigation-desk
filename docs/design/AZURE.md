# Clearline Azure design system

**v4 (21 Dec 2026): the values below are the founder-approved v4 mockup tokens** (navy `#0A1F44` / `#0D2652`, blue `#0B6BFF`, tint `#EEF5FF`, blue-grey surfaces; dark = deep navy `#081734` / `#0D2148`, the default theme). Three deliberate deviations from the mockup values, each for a rule that the mockups do not check: light `--az-azure` is `#0a66f5` (the mockup's `#0B6BFF` is 4.29:1 as a link on the page, below 4.5:1); light `--az-review` stays `#f26b0f` (the mockup's amber `#B25E00` falls in the palette lint's brown zone); dark `--az-azure` is `#3d8bff` with navy ink on buttons (`#0B6BFF` is 3.86:1 as a link on the dark page). The purple fictional-data colour is now blue (`--az-sample`), and chart series are blue shades first.

Master prompt v2, Parts C and D. Version 14 Dec 2026. This document supersedes the "Ledger" teal palette, and no teal is left in the token file.

- Tokens: `src/styles/azure-tokens.css` (prefix `--az-`).
- Pairs that must pass contrast: `src/styles/azure-pairs.ts`.
- Palette lint: `src/lib/design/palette-lint.ts`.
- Tests: `tests/azure-tokens.test.ts` (contrast, both themes, plus this document's table) and `tests/palette-lint.test.ts` (no green, teal or brown in the repo).

## Concept: azure is the colour of proof

Every payment is drawn as five evidence nodes on one line: invoice → provider → chain → batch → bank.

| Link state | Drawing | Token |
|---|---|---|
| Proven | solid azure line, filled node | `--az-matched` |
| Claimed only | dashed slate line, "?" node | `--az-claimed` |
| Pending | hollow ring, no spinner | `--az-pending` |
| Missing or contradicting | crimson break, alert node | `--az-exception` |

The line appears in the payment view, as a 5-dot mini rail in table rows, in empty states, in the demo and in the logo.

## States

Each state has an icon and a text label as well as a colour. Colour is never the only signal.

| State | Light | Dark | Shape | Text rule |
|---|---|---|---|---|
| Matched by system | outlined chip, `--az-matched` #0a6cd6 | #5aa2ff | check | |
| Approved by a person | filled `--az-approved-bg` #0858b0, white text 6.92:1 | #5aa2ff fill, #0b1020 text 7.25:1 | check + person | |
| Needs review | orange #f26b0f icon or bar on white only; tint #fff1e6 | #ff8a3d | half-circle | label always ink, never orange |
| Exception | crimson #d6264f icon and label on white; tint #fde8ee | #ff6b8a | alert | ink text on the tint (crimson on its tint is 4.23:1) |
| Claimed by provider | slate #64748b, dashed outline | #94a3b8 | "?" | the visual signature of "a claim, not proof" |
| Pending | hollow `--az-pending` ring | #8b9bd0 | ring | says what it is waiting for |
| Sample / fictional data | violet #7c3aed text or fill | #a78bfa | — | persistent 32 px banner whenever fictional data is shown |

## Forbidden colours and the lint

The lint fails on any colour, in any token, CSS, SVG, HTML or code colour literal, that is:
- hue **60–190°** with saturation above 15% (yellow-green through teal), or
- hue 15–50° with lightness below 45% (brown, dark orange, tan, khaki).

It scans `src/`, `public/` and `docs/design/`. Existing violations are frozen in `tests/fixtures/palette-baseline.json`: each file may only lose entries, and any new file fails. The list of violations is in `docs/STEP0_AUDIT.md` §7, and removing them is the next PR.

## Deviations from the brief, with reasons (founder to confirm)

1. **The green-teal band ends at 190°, not 170°.** The old Ledger teal #0e7c7b has a hue of 180°, so a 170° limit would let through the very colour the brief removes. Sky (198–200°) and azure (211°) stay clear.
2. **Light-theme sky in charts is #0284c7, not #38bdf8.** #38bdf8 is 2.14:1 on white, below the 3:1 that chart marks need. #0284c7 is 4.10:1. Dark keeps #38bdf8 (8.06:1).
3. **Orange marks sit on white only.** #f26b0f is 3.05:1 on white but 2.87:1 on `--az-bg` and 2.69:1 on `--az-surface-subtle`. The value is kept as the brief gives it. The lint pairs allow orange on `surface` and `surface-raised` only, and the meaning is always carried by the half-circle shape and an ink label.
4. **Dark `--az-border-control` is #6a7ab6, not #5b6ba3.** #5b6ba3 is 3.35:1 on the dark surface, but 2.96:1 on the raised surface used by drawers and table headers.
5. **Dark tokens the brief leaves open are derived here.** These are `nav` #070b16, `azure-hover` #8cc0ff, `azure-soft` #1b2e5a, `surface-subtle` (= raised), `pending`, `sample-tint` and the dark chart series. All are checked by the same test.
6. **The dark needs-review tint is the raised surface, not an orange tint.** A dark orange tint falls in the brown zone, so the dark theme marks needs-review with the orange icon and bar on a neutral surface.
7. **Tokens are prefixed `--az-`.** They sit beside the live app's `--cl-*` tokens until the migration.

## Type, numbers, spacing, motion (Part D)

| Role | Token | Size / line | Weight |
|---|---|---|---|
| Display | `--az-display` | 40/48 | 600 |
| H1 | `--az-h1` | 28/36 | 600 |
| H2 | `--az-h2` | 20/28 | 600 |
| H3 | `--az-h3` | 16/24 | 600 |
| Body | `--az-body` | 14/22 | 400 |
| Table | `--az-table` | 13/20 | 400 |
| Label | `--az-label` | 12/16 | 500 |

- **Fonts:** Inter for the UI, with `"tnum"` (`--az-num`) on every number. IBM Plex Mono only for hashes, addresses and IDs. The live app today uses the system font stack; `docs/STEP0_AUDIT.md` §7 records this, and self-hosting Inter is a to-do.
- **Amounts:** right-aligned with fixed decimals per column and thousands separators. The currency or token code is lighter than the value (`--az-text-2`). Never round a number the user reconciles against another system; show the full source value on hover. Residuals always carry a sign.
- **Time:** shown in the user's timezone, with UTC and the source timestamp on hover. Data freshness is always visible.
- **Spacing:** an 8-pt grid of 4, 8, 12, 16, 24, 32 and 48 px (`--az-space-*`).
- **Radius:** 4 px for controls, 8 px for panels, 999 px for chips.
- **Elevation:** one shadow (`--az-shadow-overlay`), for drawers and dialogs only.
- **Rows:** 44 px comfortable, 32 px compact.
- **Motion:** 150 ms, for state changes only. It drops to 0 under `prefers-reduced-motion`. No gradients on data, glassmorphism, emoji, 3D or confetti.

## Layout (Part E)

- **Left nav:** 240 px, collapsing to 64 px. Groups: Close, Payments, Exceptions, Batches, Evidence, Connect, Admin.
- **Top bar:** 56 px, holding the company switcher, period, data freshness, ⌘K, theme and user menu.
- **Fictional-data banner:** 32 px.
- **Evidence drawer:** 480 px, resizable.

## Components (Part G)

Each needs default, hover, focus, active, disabled, loading (skeleton), empty, error and partial-data states, in Storybook.

| Component | Key props | Notes |
|---|---|---|
| EvidenceRail | five nodes {kind, state, amount, currency, time, source, href}, links {state, reason} | node opens the raw record in the drawer; mini variant: 5 dots, `role="img"` with a full text label |
| StatusChip | state ∈ matched, approved, review, exception, claimed, pending, sample; label | icon + text + colour; accessible name such as "Claimed by provider, not proof" |
| CostWaterfall | steps [invoice, provider fee, network fee, FX (rate, source, time), received], residual, tolerance band | every bar links to its source; a table alternative is always rendered |
| ConfidenceReasons | level High/Medium/Low, reasons, ranked alternatives, whatWouldChange | **no number** until calibrated (D4) |
| CompletenessMeter | matched / open / missing with counts and value | click to filter; table alternative |
| HashPill | value, network, token, explorerUrl, warnings | middle truncation; copy; network and token badges; wrong-network warning |
| AmountCell / TimeCell | value, currency, source value; iso, source, zone | rules above |
| AuditTrail | events {who, what, when, before, after, reason} | read-only; append-only in the database |
| Drawer, Dialog, Toast, CommandPalette | | one elevation; focus returns on close |
| Table | sort, filter, virtualise, sticky header, resize, density | selected row `--az-azure-soft` with a 3 px azure left bar |
| Dropzone, ValidationReport, Stepper, Tooltip | | |
| Empty states | | line art in the approved palette, using the clear line |

## Colour-vision simulation (`tests/palette-cvd.test.ts`)

The state colours and chart series are simulated for protanopia, deuteranopia and tritanopia, and the results are snapshotted. Matched stays at least ΔE 15 (CIE76) from exception, review and claimed in every simulation. The lowest of these is matched vs claimed under tritanopia in light, at 18.5.

These pairs come close and are told apart by shape and label, never by colour alone:

| Pair | Where | ΔE | How they differ |
|---|---|---|---|
| Claimed vs pending | all, worst under tritanopia | 6–7 | dashed line + "?" vs hollow ring |
| Needs review vs exception | tritanopia | 12–15 | half-circle vs alert triangle; the label |
| Matched (azure) vs sample (violet) | dark, protanopia and deuteranopia | 5–7 | sample is a banner and badge, never a rail state |

## Contrast record (generated from the token file; checked by `tests/azure-tokens.test.ts`)

| Theme | Foreground | Background | Ratio | Minimum |
|---|---|---|---|---|
| light | `--az-text` #0b1a33 | `--az-bg` #f4f7fc | 16.17:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-bg` #f4f7fc | 5.50:1 | 4.5:1 |
| light | `--az-azure-text` #0756d1 | `--az-bg` #f4f7fc | 6.00:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-surface` #ffffff | 17.36:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-surface` #ffffff | 5.91:1 | 4.5:1 |
| light | `--az-azure-text` #0756d1 | `--az-surface` #ffffff | 6.44:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-surface-subtle` #e9eef6 | 14.90:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-surface-subtle` #e9eef6 | 5.07:1 | 4.5:1 |
| light | `--az-azure-text` #0756d1 | `--az-surface-subtle` #e9eef6 | 5.53:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-surface-raised` #ffffff | 17.36:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-surface-raised` #ffffff | 5.91:1 | 4.5:1 |
| light | `--az-azure-text` #0756d1 | `--az-surface-raised` #ffffff | 6.44:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-azure-soft` #eef5ff | 15.82:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-azure-soft` #eef5ff | 5.39:1 | 4.5:1 |
| light | `--az-azure-text` #0756d1 | `--az-azure-soft` #eef5ff | 5.87:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-review-tint` #fff4dc | 15.89:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-review-tint` #fff4dc | 5.41:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-exception-tint` #fde8ec | 14.82:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-exception-tint` #fde8ec | 5.04:1 | 4.5:1 |
| light | `--az-text` #0b1a33 | `--az-sample-tint` #eef5ff | 15.82:1 | 4.5:1 |
| light | `--az-text-2` #55657f | `--az-sample-tint` #eef5ff | 5.39:1 | 4.5:1 |
| light | `--az-azure` #0a66f5 | `--az-surface` #ffffff | 4.96:1 | 4.5:1 |
| light | `--az-azure` #0a66f5 | `--az-bg` #f4f7fc | 4.62:1 | 4.5:1 |
| light | `--az-on-azure` #ffffff | `--az-azure` #0a66f5 | 4.96:1 | 4.5:1 |
| light | `--az-on-azure` #ffffff | `--az-azure-hover` #0756d1 | 6.44:1 | 4.5:1 |
| light | `--az-on-approved` #ffffff | `--az-approved-bg` #0756d1 | 6.44:1 | 4.5:1 |
| light | `--az-exception` #c21d3a | `--az-surface` #ffffff | 5.95:1 | 4.5:1 |
| light | `--az-claimed` #55657f | `--az-surface` #ffffff | 5.91:1 | 4.5:1 |
| light | `--az-sample` #0756d1 | `--az-surface` #ffffff | 6.44:1 | 4.5:1 |
| light | `--az-sample` #0756d1 | `--az-sample-tint` #eef5ff | 5.87:1 | 4.5:1 |
| light | `--az-on-sample` #ffffff | `--az-sample` #0756d1 | 6.44:1 | 4.5:1 |
| light | `--az-nav-text` #afc0e0 | `--az-nav` #0a1f44 | 8.85:1 | 4.5:1 |
| light | `--az-nav-active` #3d8bff | `--az-nav` #0a1f44 | 4.90:1 | 4.5:1 |
| light | `--az-border-control` #7a869c | `--az-bg` #f4f7fc | 3.42:1 | 3:1 |
| light | `--az-focus` #0b6bff | `--az-bg` #f4f7fc | 4.29:1 | 3:1 |
| light | `--az-matched` #0b6bff | `--az-bg` #f4f7fc | 4.29:1 | 3:1 |
| light | `--az-exception` #c21d3a | `--az-bg` #f4f7fc | 5.54:1 | 3:1 |
| light | `--az-claimed` #55657f | `--az-bg` #f4f7fc | 5.50:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-bg` #f4f7fc | 4.80:1 | 3:1 |
| light | `--az-sample` #0756d1 | `--az-bg` #f4f7fc | 6.00:1 | 3:1 |
| light | `--az-border-control` #7a869c | `--az-surface` #ffffff | 3.67:1 | 3:1 |
| light | `--az-focus` #0b6bff | `--az-surface` #ffffff | 4.60:1 | 3:1 |
| light | `--az-matched` #0b6bff | `--az-surface` #ffffff | 4.60:1 | 3:1 |
| light | `--az-exception` #c21d3a | `--az-surface` #ffffff | 5.95:1 | 3:1 |
| light | `--az-claimed` #55657f | `--az-surface` #ffffff | 5.91:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-surface` #ffffff | 5.15:1 | 3:1 |
| light | `--az-sample` #0756d1 | `--az-surface` #ffffff | 6.44:1 | 3:1 |
| light | `--az-border-control` #7a869c | `--az-surface-subtle` #e9eef6 | 3.15:1 | 3:1 |
| light | `--az-focus` #0b6bff | `--az-surface-subtle` #e9eef6 | 3.95:1 | 3:1 |
| light | `--az-matched` #0b6bff | `--az-surface-subtle` #e9eef6 | 3.95:1 | 3:1 |
| light | `--az-exception` #c21d3a | `--az-surface-subtle` #e9eef6 | 5.11:1 | 3:1 |
| light | `--az-claimed` #55657f | `--az-surface-subtle` #e9eef6 | 5.07:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-surface-subtle` #e9eef6 | 4.42:1 | 3:1 |
| light | `--az-sample` #0756d1 | `--az-surface-subtle` #e9eef6 | 5.53:1 | 3:1 |
| light | `--az-border-control` #7a869c | `--az-surface-raised` #ffffff | 3.67:1 | 3:1 |
| light | `--az-focus` #0b6bff | `--az-surface-raised` #ffffff | 4.60:1 | 3:1 |
| light | `--az-matched` #0b6bff | `--az-surface-raised` #ffffff | 4.60:1 | 3:1 |
| light | `--az-exception` #c21d3a | `--az-surface-raised` #ffffff | 5.95:1 | 3:1 |
| light | `--az-claimed` #55657f | `--az-surface-raised` #ffffff | 5.91:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-surface-raised` #ffffff | 5.15:1 | 3:1 |
| light | `--az-sample` #0756d1 | `--az-surface-raised` #ffffff | 6.44:1 | 3:1 |
| light | `--az-review` #f26b0f | `--az-surface` #ffffff | 3.05:1 | 3:1 |
| light | `--az-review` #f26b0f | `--az-surface-raised` #ffffff | 3.05:1 | 3:1 |
| light | `--az-viz-1` #0b6bff | `--az-surface` #ffffff | 4.60:1 | 3:1 |
| light | `--az-viz-2` #0a1f44 | `--az-surface` #ffffff | 16.25:1 | 3:1 |
| light | `--az-viz-3` #3d7fe0 | `--az-surface` #ffffff | 3.95:1 | 3:1 |
| light | `--az-viz-4` #163566 | `--az-surface` #ffffff | 12.10:1 | 3:1 |
| light | `--az-viz-5` #0756d1 | `--az-surface` #ffffff | 6.44:1 | 3:1 |
| light | `--az-viz-6` #f26b0f | `--az-surface` #ffffff | 3.05:1 | 3:1 |
| light | `--az-viz-7` #c21d3a | `--az-surface` #ffffff | 5.95:1 | 3:1 |
| light | `--az-viz-8` #64748b | `--az-surface` #ffffff | 4.76:1 | 3:1 |
| dark | `--az-text` #e6edfa | `--az-bg` #081734 | 15.10:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-bg` #081734 | 8.11:1 | 4.5:1 |
| dark | `--az-azure-text` #7fb0ff | `--az-bg` #081734 | 8.08:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-surface` #0d2148 | 13.45:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-surface` #0d2148 | 7.22:1 | 4.5:1 |
| dark | `--az-azure-text` #7fb0ff | `--az-surface` #0d2148 | 7.19:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-surface-subtle` #18315d | 10.91:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-surface-subtle` #18315d | 5.86:1 | 4.5:1 |
| dark | `--az-azure-text` #7fb0ff | `--az-surface-subtle` #18315d | 5.84:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-surface-raised` #12305f | 11.07:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-surface-raised` #12305f | 5.94:1 | 4.5:1 |
| dark | `--az-azure-text` #7fb0ff | `--az-surface-raised` #12305f | 5.92:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-azure-soft` #12305f | 11.07:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-azure-soft` #12305f | 5.94:1 | 4.5:1 |
| dark | `--az-azure-text` #7fb0ff | `--az-azure-soft` #12305f | 5.92:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-review-tint` #18315d | 10.91:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-review-tint` #18315d | 5.86:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-exception-tint` #3d1424 | 13.49:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-exception-tint` #3d1424 | 7.24:1 | 4.5:1 |
| dark | `--az-text` #e6edfa | `--az-sample-tint` #12305f | 11.07:1 | 4.5:1 |
| dark | `--az-text-2` #9db0d3 | `--az-sample-tint` #12305f | 5.94:1 | 4.5:1 |
| dark | `--az-azure` #3d8bff | `--az-surface` #0d2148 | 4.77:1 | 4.5:1 |
| dark | `--az-azure` #3d8bff | `--az-bg` #081734 | 5.36:1 | 4.5:1 |
| dark | `--az-on-azure` #081734 | `--az-azure` #3d8bff | 5.36:1 | 4.5:1 |
| dark | `--az-on-azure` #081734 | `--az-azure-hover` #7fb0ff | 8.08:1 | 4.5:1 |
| dark | `--az-on-approved` #081734 | `--az-approved-bg` #3d8bff | 5.36:1 | 4.5:1 |
| dark | `--az-exception` #ff7b92 | `--az-surface` #0d2148 | 6.40:1 | 4.5:1 |
| dark | `--az-claimed` #9db0d3 | `--az-surface` #0d2148 | 7.22:1 | 4.5:1 |
| dark | `--az-sample` #9cc3ff | `--az-surface` #0d2148 | 8.78:1 | 4.5:1 |
| dark | `--az-sample` #9cc3ff | `--az-sample-tint` #12305f | 7.23:1 | 4.5:1 |
| dark | `--az-on-sample` #081734 | `--az-sample` #9cc3ff | 9.86:1 | 4.5:1 |
| dark | `--az-nav-text` #afc0e0 | `--az-nav` #0a1f44 | 8.85:1 | 4.5:1 |
| dark | `--az-nav-active` #3d8bff | `--az-nav` #0a1f44 | 4.90:1 | 4.5:1 |
| dark | `--az-border-control` #6f86b0 | `--az-bg` #081734 | 4.83:1 | 3:1 |
| dark | `--az-focus` #7fb0ff | `--az-bg` #081734 | 8.08:1 | 3:1 |
| dark | `--az-matched` #3d8bff | `--az-bg` #081734 | 5.36:1 | 3:1 |
| dark | `--az-exception` #ff7b92 | `--az-bg` #081734 | 7.19:1 | 3:1 |
| dark | `--az-claimed` #9db0d3 | `--az-bg` #081734 | 8.11:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-bg` #081734 | 6.51:1 | 3:1 |
| dark | `--az-sample` #9cc3ff | `--az-bg` #081734 | 9.86:1 | 3:1 |
| dark | `--az-border-control` #6f86b0 | `--az-surface` #0d2148 | 4.30:1 | 3:1 |
| dark | `--az-focus` #7fb0ff | `--az-surface` #0d2148 | 7.19:1 | 3:1 |
| dark | `--az-matched` #3d8bff | `--az-surface` #0d2148 | 4.77:1 | 3:1 |
| dark | `--az-exception` #ff7b92 | `--az-surface` #0d2148 | 6.40:1 | 3:1 |
| dark | `--az-claimed` #9db0d3 | `--az-surface` #0d2148 | 7.22:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-surface` #0d2148 | 5.80:1 | 3:1 |
| dark | `--az-sample` #9cc3ff | `--az-surface` #0d2148 | 8.78:1 | 3:1 |
| dark | `--az-border-control` #6f86b0 | `--az-surface-subtle` #18315d | 3.49:1 | 3:1 |
| dark | `--az-focus` #7fb0ff | `--az-surface-subtle` #18315d | 5.84:1 | 3:1 |
| dark | `--az-matched` #3d8bff | `--az-surface-subtle` #18315d | 3.87:1 | 3:1 |
| dark | `--az-exception` #ff7b92 | `--az-surface-subtle` #18315d | 5.20:1 | 3:1 |
| dark | `--az-claimed` #9db0d3 | `--az-surface-subtle` #18315d | 5.86:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-surface-subtle` #18315d | 4.70:1 | 3:1 |
| dark | `--az-sample` #9cc3ff | `--az-surface-subtle` #18315d | 7.13:1 | 3:1 |
| dark | `--az-border-control` #6f86b0 | `--az-surface-raised` #12305f | 3.54:1 | 3:1 |
| dark | `--az-focus` #7fb0ff | `--az-surface-raised` #12305f | 5.92:1 | 3:1 |
| dark | `--az-matched` #3d8bff | `--az-surface-raised` #12305f | 3.93:1 | 3:1 |
| dark | `--az-exception` #ff7b92 | `--az-surface-raised` #12305f | 5.27:1 | 3:1 |
| dark | `--az-claimed` #9db0d3 | `--az-surface-raised` #12305f | 5.94:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-surface-raised` #12305f | 4.77:1 | 3:1 |
| dark | `--az-sample` #9cc3ff | `--az-surface-raised` #12305f | 7.23:1 | 3:1 |
| dark | `--az-review` #f2b45a | `--az-surface` #0d2148 | 8.62:1 | 3:1 |
| dark | `--az-review` #f2b45a | `--az-surface-raised` #12305f | 7.10:1 | 3:1 |
| dark | `--az-viz-1` #3d8bff | `--az-surface` #0d2148 | 4.77:1 | 3:1 |
| dark | `--az-viz-2` #9cc3ff | `--az-surface` #0d2148 | 8.78:1 | 3:1 |
| dark | `--az-viz-3` #0b6bff | `--az-surface` #0d2148 | 3.43:1 | 3:1 |
| dark | `--az-viz-4` #dceaff | `--az-surface` #0d2148 | 12.99:1 | 3:1 |
| dark | `--az-viz-5` #7fb0ff | `--az-surface` #0d2148 | 7.19:1 | 3:1 |
| dark | `--az-viz-6` #f2b45a | `--az-surface` #0d2148 | 8.62:1 | 3:1 |
| dark | `--az-viz-7` #ff7b92 | `--az-surface` #0d2148 | 6.40:1 | 3:1 |
| dark | `--az-viz-8` #6f86b0 | `--az-surface` #0d2148 | 4.30:1 | 3:1 |
