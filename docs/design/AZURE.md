# Clearline Azure design system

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
| light | `--az-text` #0e1525 | `--az-bg` #f7f8fb | 17.16:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-bg` #f7f8fb | 5.53:1 | 4.5:1 |
| light | `--az-azure-text` #0858b0 | `--az-bg` #f7f8fb | 6.52:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-surface` #ffffff | 18.22:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-surface` #ffffff | 5.87:1 | 4.5:1 |
| light | `--az-azure-text` #0858b0 | `--az-surface` #ffffff | 6.92:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-surface-subtle` #eef1f6 | 16.09:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-surface-subtle` #eef1f6 | 5.18:1 | 4.5:1 |
| light | `--az-azure-text` #0858b0 | `--az-surface-subtle` #eef1f6 | 6.12:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-surface-raised` #ffffff | 18.22:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-surface-raised` #ffffff | 5.87:1 | 4.5:1 |
| light | `--az-azure-text` #0858b0 | `--az-surface-raised` #ffffff | 6.92:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-azure-soft` #e8f2fd | 16.09:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-azure-soft` #e8f2fd | 5.19:1 | 4.5:1 |
| light | `--az-azure-text` #0858b0 | `--az-azure-soft` #e8f2fd | 6.12:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-review-tint` #fff1e6 | 16.46:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-review-tint` #fff1e6 | 5.30:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-exception-tint` #fde8ee | 15.58:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-exception-tint` #fde8ee | 5.02:1 | 4.5:1 |
| light | `--az-text` #0e1525 | `--az-sample-tint` #f3eefe | 16.03:1 | 4.5:1 |
| light | `--az-text-2` #5b6578 | `--az-sample-tint` #f3eefe | 5.16:1 | 4.5:1 |
| light | `--az-azure` #0a6cd6 | `--az-surface` #ffffff | 5.09:1 | 4.5:1 |
| light | `--az-azure` #0a6cd6 | `--az-bg` #f7f8fb | 4.79:1 | 4.5:1 |
| light | `--az-on-azure` #ffffff | `--az-azure` #0a6cd6 | 5.09:1 | 4.5:1 |
| light | `--az-on-azure` #ffffff | `--az-azure-hover` #0858b0 | 6.92:1 | 4.5:1 |
| light | `--az-on-approved` #ffffff | `--az-approved-bg` #0858b0 | 6.92:1 | 4.5:1 |
| light | `--az-exception` #d6264f | `--az-surface` #ffffff | 4.94:1 | 4.5:1 |
| light | `--az-claimed` #64748b | `--az-surface` #ffffff | 4.76:1 | 4.5:1 |
| light | `--az-sample` #7c3aed | `--az-surface` #ffffff | 5.70:1 | 4.5:1 |
| light | `--az-sample` #7c3aed | `--az-sample-tint` #f3eefe | 5.01:1 | 4.5:1 |
| light | `--az-on-sample` #ffffff | `--az-sample` #7c3aed | 5.70:1 | 4.5:1 |
| light | `--az-nav-text` #c7d0e6 | `--az-nav` #0b1020 | 12.26:1 | 4.5:1 |
| light | `--az-nav-active` #5aa2ff | `--az-nav` #0b1020 | 7.25:1 | 4.5:1 |
| light | `--az-border-control` #7a869c | `--az-bg` #f7f8fb | 3.46:1 | 3:1 |
| light | `--az-focus` #0a6cd6 | `--az-bg` #f7f8fb | 4.79:1 | 3:1 |
| light | `--az-matched` #0a6cd6 | `--az-bg` #f7f8fb | 4.79:1 | 3:1 |
| light | `--az-exception` #d6264f | `--az-bg` #f7f8fb | 4.65:1 | 3:1 |
| light | `--az-claimed` #64748b | `--az-bg` #f7f8fb | 4.48:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-bg` #f7f8fb | 4.85:1 | 3:1 |
| light | `--az-sample` #7c3aed | `--az-bg` #f7f8fb | 5.37:1 | 3:1 |
| light | `--az-border-control` #7a869c | `--az-surface` #ffffff | 3.67:1 | 3:1 |
| light | `--az-focus` #0a6cd6 | `--az-surface` #ffffff | 5.09:1 | 3:1 |
| light | `--az-matched` #0a6cd6 | `--az-surface` #ffffff | 5.09:1 | 3:1 |
| light | `--az-exception` #d6264f | `--az-surface` #ffffff | 4.94:1 | 3:1 |
| light | `--az-claimed` #64748b | `--az-surface` #ffffff | 4.76:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-surface` #ffffff | 5.15:1 | 3:1 |
| light | `--az-sample` #7c3aed | `--az-surface` #ffffff | 5.70:1 | 3:1 |
| light | `--az-border-control` #7a869c | `--az-surface-subtle` #eef1f6 | 3.24:1 | 3:1 |
| light | `--az-focus` #0a6cd6 | `--az-surface-subtle` #eef1f6 | 4.49:1 | 3:1 |
| light | `--az-matched` #0a6cd6 | `--az-surface-subtle` #eef1f6 | 4.49:1 | 3:1 |
| light | `--az-exception` #d6264f | `--az-surface-subtle` #eef1f6 | 4.36:1 | 3:1 |
| light | `--az-claimed` #64748b | `--az-surface-subtle` #eef1f6 | 4.20:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-surface-subtle` #eef1f6 | 4.55:1 | 3:1 |
| light | `--az-sample` #7c3aed | `--az-surface-subtle` #eef1f6 | 5.03:1 | 3:1 |
| light | `--az-border-control` #7a869c | `--az-surface-raised` #ffffff | 3.67:1 | 3:1 |
| light | `--az-focus` #0a6cd6 | `--az-surface-raised` #ffffff | 5.09:1 | 3:1 |
| light | `--az-matched` #0a6cd6 | `--az-surface-raised` #ffffff | 5.09:1 | 3:1 |
| light | `--az-exception` #d6264f | `--az-surface-raised` #ffffff | 4.94:1 | 3:1 |
| light | `--az-claimed` #64748b | `--az-surface-raised` #ffffff | 4.76:1 | 3:1 |
| light | `--az-pending` #5b6ba3 | `--az-surface-raised` #ffffff | 5.15:1 | 3:1 |
| light | `--az-sample` #7c3aed | `--az-surface-raised` #ffffff | 5.70:1 | 3:1 |
| light | `--az-review` #f26b0f | `--az-surface` #ffffff | 3.05:1 | 3:1 |
| light | `--az-review` #f26b0f | `--az-surface-raised` #ffffff | 3.05:1 | 3:1 |
| light | `--az-viz-1` #0a6cd6 | `--az-surface` #ffffff | 5.09:1 | 3:1 |
| light | `--az-viz-2` #4338ca | `--az-surface` #ffffff | 7.90:1 | 3:1 |
| light | `--az-viz-3` #0284c7 | `--az-surface` #ffffff | 4.10:1 | 3:1 |
| light | `--az-viz-4` #8b5cf6 | `--az-surface` #ffffff | 4.23:1 | 3:1 |
| light | `--az-viz-5` #d63384 | `--az-surface` #ffffff | 4.50:1 | 3:1 |
| light | `--az-viz-6` #f26b0f | `--az-surface` #ffffff | 3.05:1 | 3:1 |
| light | `--az-viz-7` #d6264f | `--az-surface` #ffffff | 4.94:1 | 3:1 |
| light | `--az-viz-8` #64748b | `--az-surface` #ffffff | 4.76:1 | 3:1 |
| dark | `--az-text` #e8ecf8 | `--az-bg` #0b1020 | 16.03:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-bg` #0b1020 | 7.78:1 | 4.5:1 |
| dark | `--az-azure-text` #5aa2ff | `--az-bg` #0b1020 | 7.25:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-surface` #121935 | 14.62:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-surface` #121935 | 7.09:1 | 4.5:1 |
| dark | `--az-azure-text` #5aa2ff | `--az-surface` #121935 | 6.62:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-surface-subtle` #1a2347 | 12.93:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-surface-subtle` #1a2347 | 6.27:1 | 4.5:1 |
| dark | `--az-azure-text` #5aa2ff | `--az-surface-subtle` #1a2347 | 5.85:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-surface-raised` #1a2347 | 12.93:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-surface-raised` #1a2347 | 6.27:1 | 4.5:1 |
| dark | `--az-azure-text` #5aa2ff | `--az-surface-raised` #1a2347 | 5.85:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-azure-soft` #1b2e5a | 11.22:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-azure-soft` #1b2e5a | 5.44:1 | 4.5:1 |
| dark | `--az-azure-text` #5aa2ff | `--az-azure-soft` #1b2e5a | 5.08:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-review-tint` #1a2347 | 12.93:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-review-tint` #1a2347 | 6.27:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-exception-tint` #3a1b2e | 12.92:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-exception-tint` #3a1b2e | 6.27:1 | 4.5:1 |
| dark | `--az-text` #e8ecf8 | `--az-sample-tint` #231d45 | 13.34:1 | 4.5:1 |
| dark | `--az-text-2` #9aa6c4 | `--az-sample-tint` #231d45 | 6.47:1 | 4.5:1 |
| dark | `--az-azure` #5aa2ff | `--az-surface` #121935 | 6.62:1 | 4.5:1 |
| dark | `--az-azure` #5aa2ff | `--az-bg` #0b1020 | 7.25:1 | 4.5:1 |
| dark | `--az-on-azure` #0b1020 | `--az-azure` #5aa2ff | 7.25:1 | 4.5:1 |
| dark | `--az-on-azure` #0b1020 | `--az-azure-hover` #8cc0ff | 10.01:1 | 4.5:1 |
| dark | `--az-on-approved` #0b1020 | `--az-approved-bg` #5aa2ff | 7.25:1 | 4.5:1 |
| dark | `--az-exception` #ff6b8a | `--az-surface` #121935 | 6.35:1 | 4.5:1 |
| dark | `--az-claimed` #94a3b8 | `--az-surface` #121935 | 6.73:1 | 4.5:1 |
| dark | `--az-sample` #a78bfa | `--az-surface` #121935 | 6.34:1 | 4.5:1 |
| dark | `--az-sample` #a78bfa | `--az-sample-tint` #231d45 | 5.79:1 | 4.5:1 |
| dark | `--az-on-sample` #0b1020 | `--az-sample` #a78bfa | 6.96:1 | 4.5:1 |
| dark | `--az-nav-text` #c7d0e6 | `--az-nav` #070b16 | 12.72:1 | 4.5:1 |
| dark | `--az-nav-active` #5aa2ff | `--az-nav` #070b16 | 7.53:1 | 4.5:1 |
| dark | `--az-border-control` #6a7ab6 | `--az-bg` #0b1020 | 4.57:1 | 3:1 |
| dark | `--az-focus` #5aa2ff | `--az-bg` #0b1020 | 7.25:1 | 3:1 |
| dark | `--az-matched` #5aa2ff | `--az-bg` #0b1020 | 7.25:1 | 3:1 |
| dark | `--az-exception` #ff6b8a | `--az-bg` #0b1020 | 6.96:1 | 3:1 |
| dark | `--az-claimed` #94a3b8 | `--az-bg` #0b1020 | 7.38:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-bg` #0b1020 | 6.94:1 | 3:1 |
| dark | `--az-sample` #a78bfa | `--az-bg` #0b1020 | 6.96:1 | 3:1 |
| dark | `--az-border-control` #6a7ab6 | `--az-surface` #121935 | 4.17:1 | 3:1 |
| dark | `--az-focus` #5aa2ff | `--az-surface` #121935 | 6.62:1 | 3:1 |
| dark | `--az-matched` #5aa2ff | `--az-surface` #121935 | 6.62:1 | 3:1 |
| dark | `--az-exception` #ff6b8a | `--az-surface` #121935 | 6.35:1 | 3:1 |
| dark | `--az-claimed` #94a3b8 | `--az-surface` #121935 | 6.73:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-surface` #121935 | 6.33:1 | 3:1 |
| dark | `--az-sample` #a78bfa | `--az-surface` #121935 | 6.34:1 | 3:1 |
| dark | `--az-border-control` #6a7ab6 | `--az-surface-subtle` #1a2347 | 3.69:1 | 3:1 |
| dark | `--az-focus` #5aa2ff | `--az-surface-subtle` #1a2347 | 5.85:1 | 3:1 |
| dark | `--az-matched` #5aa2ff | `--az-surface-subtle` #1a2347 | 5.85:1 | 3:1 |
| dark | `--az-exception` #ff6b8a | `--az-surface-subtle` #1a2347 | 5.61:1 | 3:1 |
| dark | `--az-claimed` #94a3b8 | `--az-surface-subtle` #1a2347 | 5.96:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-surface-subtle` #1a2347 | 5.60:1 | 3:1 |
| dark | `--az-sample` #a78bfa | `--az-surface-subtle` #1a2347 | 5.61:1 | 3:1 |
| dark | `--az-border-control` #6a7ab6 | `--az-surface-raised` #1a2347 | 3.69:1 | 3:1 |
| dark | `--az-focus` #5aa2ff | `--az-surface-raised` #1a2347 | 5.85:1 | 3:1 |
| dark | `--az-matched` #5aa2ff | `--az-surface-raised` #1a2347 | 5.85:1 | 3:1 |
| dark | `--az-exception` #ff6b8a | `--az-surface-raised` #1a2347 | 5.61:1 | 3:1 |
| dark | `--az-claimed` #94a3b8 | `--az-surface-raised` #1a2347 | 5.96:1 | 3:1 |
| dark | `--az-pending` #8b9bd0 | `--az-surface-raised` #1a2347 | 5.60:1 | 3:1 |
| dark | `--az-sample` #a78bfa | `--az-surface-raised` #1a2347 | 5.61:1 | 3:1 |
| dark | `--az-review` #ff8a3d | `--az-surface` #121935 | 7.36:1 | 3:1 |
| dark | `--az-review` #ff8a3d | `--az-surface-raised` #1a2347 | 6.51:1 | 3:1 |
| dark | `--az-viz-1` #5aa2ff | `--az-surface` #121935 | 6.62:1 | 3:1 |
| dark | `--az-viz-2` #818cf8 | `--az-surface` #121935 | 5.79:1 | 3:1 |
| dark | `--az-viz-3` #38bdf8 | `--az-surface` #121935 | 8.06:1 | 3:1 |
| dark | `--az-viz-4` #a78bfa | `--az-surface` #121935 | 6.34:1 | 3:1 |
| dark | `--az-viz-5` #f06bb0 | `--az-surface` #121935 | 6.11:1 | 3:1 |
| dark | `--az-viz-6` #ff8a3d | `--az-surface` #121935 | 7.36:1 | 3:1 |
| dark | `--az-viz-7` #ff6b8a | `--az-surface` #121935 | 6.35:1 | 3:1 |
| dark | `--az-viz-8` #94a3b8 | `--az-surface` #121935 | 6.73:1 | 3:1 |
