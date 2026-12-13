# Clearline Ledger design system

Status: **tokens and contrast test in place; components and screens not yet built.** The UI is marked
"needs user validation" until at least five finance or payment-ops users have tried it (master prompt 3.8).

Source of truth: `src/styles/ledger-tokens.css`. Pairs and minimums: `src/styles/ledger-pairs.ts`.
Check: `tests/ledger-tokens.test.ts` recomputes every ratio below from the hex values and fails CI under
4.5:1 for text or 3:1 for UI boundaries. The table in this file must match the test exactly.

## Concept: the clear line
Every payment is five evidence nodes on one horizontal line: **Invoice → Provider → Chain → Batch → Bank**.

| Connector | Drawn as | Means |
|---|---|---|
| Proven | solid `--ld-accent` | both ends' evidence is on screen and the link rule passed |
| Claimed | dashed `--ld-st-claimed-fg` | a provider says so; not proven |
| Pending | dashed `--ld-st-pending-fg` | the record has not arrived yet |
| Broken | gap with ⚠ in `--ld-st-exception-fg` | evidence contradicts or is missing past its expected time |

The line appears in the payment view (EvidenceRail), table rows (64 px mini rail), the logo, empty states and the
demo tour. Banned: gradients on data, glassmorphism, emoji, 3D illustration, confetti, cream or beige backgrounds,
animation other than 120–180 ms state transitions (none under `prefers-reduced-motion`).

## Deviations from the brief, with reasons
1. **`--ld-accent-text` #0A6E6D added (light).** The brief's teal #0E7C7B as text is 4.44:1 on
   `--accent-soft` (selected row) and 4.46:1 on `--surface-sunken` (table header). Both are below 4.5:1, so links
   and teal text use #0A6E6D (at least 5.37:1 on every light surface). #0E7C7B stays for buttons (white text 5.01:1),
   the clear line and the focus ring.
2. **Dark tokens the brief leaves open are derived:** ink-400 #8C9DB0, line #1F3044, line-strong #6A819C, nav
   #060E16, accent-hover #5EEAD4, accent-soft #133741 (accent at 14% over surface), pending #A3B1C2. Status chip
   backgrounds are each status colour at 12% over `--ld-surface`, written as solid hex so the test can check them.
3. **Dark ink-900 ratio.** The brief says 15.6:1. That is the ratio on `--canvas`; on `--surface` it is 14.31:1.
   Both pass.
4. **Navigation conflict, open.** Draft PR #272 moved the current app to six top-bar sections. The brief asks for a
   240 px left navigation in five groups (Close, Evidence, Data, Accounting, Admin). The Product Designer favours
   the brief: a treasury-terminal feel and room for 22 pages. The Front-end Lead notes that a phone at 390 px needs
   the nav collapsed into a drawer anyway, and that #272's grouping and tests carry over. **Recommendation:** adopt
   the left nav, reuse #272's group model and its tests, and treat #272 as superseded once the shell lands. The
   founder decides.
5. **Token names are prefixed `--ld-`.** This avoids clashes with the current `--cl-*` tokens and older
   un-prefixed names (`--line`, `--panel`) still used in CSS modules. The migration PR maps `--cl-*` onto
   `--ld-*` in one place.

## Type, spacing, layout
- Inter (self-hosted, variable) for UI. `font-feature-settings: "tnum" 1, "cv11" 1` (`--ld-num`) on every
  number. IBM Plex Mono for hashes, addresses, IDs and references.
- Scale: Display 28/36/600, H1 22/30/600, H2 18/26/600, H3 15/22/600, Body 14/22/400, Table 13/20/400,
  Label 12/16/500 (+0.02em), Micro 11/16/500 (metadata only).
- Spacing 4, 8, 12, 16, 24, 32, 48. Radius 6 px (controls, cards), 999 px (chips). One shadow, for dialogs and
  drawers only.
- Shell: left nav 240 px (64 px collapsed); top bar 56 px; fictional-data banner 32 px; evidence drawer 480 px;
  rows 44 px comfortable / 32 px compact; minimum target 24 px.
- Amounts: right-aligned, tabular, fixed decimals (USDT/USDC 2 in tables and 6 in evidence; SGD/USD 2), currency
  code after the amount in `--ld-ink-600`, minus sign U+2212, residuals always signed, never colour alone.
- Times: user's timezone, e.g. "14 Dec 2026, 09:41 SGT"; UTC and source timestamp on hover; relative time only in
  notifications.

## Component list (to build, each with empty, loading (skeleton), error (reason + retry) and partial-data states)
| Component | Key props | Notes |
|---|---|---|
| EvidenceRail | five nodes {kind, status, amount, currency, time, source, recordHref}, links {state, reason} | node click opens the raw record in the drawer; mini variant: 5 dots, 64 px, `role="img"` with full text label |
| StatusChip | status ∈ matched, review, exception, claimed, onchain, pending; label | icon + text + colour; accessible name such as "Status: claimed by provider, not yet proven"; never a bare tick |
| CostWaterfall | steps [invoice, provider fee, network fee, FX (rate, source, time), bank credit], residual, tolerance band | each bar links to its source; table alternative always rendered |
| ConfidenceMeter | level (High/Medium/Low), contributions [{field, llr}], whatWouldChange | 5 segments; reasons as +/− weights from THEORY.md §3 |
| CompletenessMeter | segments {matched, review, exception, missing} with counts and value per currency | click a segment to filter; table alternative |
| HashPill | value, network (TRON/ETH), token, explorerUrl, warnings | middle truncation (0x3f9a…c21e); copy with "Copied" toast; external-link icon; wrong-network and address-reuse warnings |
| AmountCell / TimeCell | value, currency, context (table/evidence); iso, source | rules above |
| AuditTrail | events [{who, what, when, before, after, reason}] | read-only, lock icon; append-only in the database |
| FictionalBanner | — | 32 px violet-outlined bar "Sample company · fictional data" whenever demo data is shown |
| EvidenceDrawer | open record, width | 480 px, resizable; keeps table position and focus return |
| DataTable | columns, density, saved filters | sticky header and first column; selected row `--ld-accent-soft` with a 3 px teal left bar; virtualised over 200 rows |
| EmptyState / Skeleton / ErrorState / PartialState | action | empty uses a faint clear-line illustration and one action |

## Contrast record (generated from the token file; checked by `tests/ledger-tokens.test.ts`)
| Theme | Foreground | Background | Ratio | Minimum | Use |
|---|---|---|---|---|---|
| light | `--ld-ink-900` #0b1b2b | `--ld-canvas` #f4f7fa | 16.20:1 | 4.5:1 | primary text |
| light | `--ld-ink-600` #52667a | `--ld-canvas` #f4f7fa | 5.52:1 | 4.5:1 | secondary text, labels |
| light | `--ld-ink-400` #5b6f84 | `--ld-canvas` #f4f7fa | 4.82:1 | 4.5:1 | placeholder, metadata |
| light | `--ld-accent-text` #0a6e6d | `--ld-canvas` #f4f7fa | 5.64:1 | 4.5:1 | links and teal text |
| light | `--ld-line-strong` #7b8ca0 | `--ld-canvas` #f4f7fa | 3.20:1 | 3:1 | input and control borders (UI) |
| light | `--ld-focus` #0e7c7b | `--ld-canvas` #f4f7fa | 4.66:1 | 3:1 | focus ring (UI) |
| light | `--ld-ink-900` #0b1b2b | `--ld-surface` #ffffff | 17.41:1 | 4.5:1 | primary text |
| light | `--ld-ink-600` #52667a | `--ld-surface` #ffffff | 5.93:1 | 4.5:1 | secondary text, labels |
| light | `--ld-ink-400` #5b6f84 | `--ld-surface` #ffffff | 5.18:1 | 4.5:1 | placeholder, metadata |
| light | `--ld-accent-text` #0a6e6d | `--ld-surface` #ffffff | 6.06:1 | 4.5:1 | links and teal text |
| light | `--ld-line-strong` #7b8ca0 | `--ld-surface` #ffffff | 3.44:1 | 3:1 | input and control borders (UI) |
| light | `--ld-focus` #0e7c7b | `--ld-surface` #ffffff | 5.01:1 | 3:1 | focus ring (UI) |
| light | `--ld-ink-900` #0b1b2b | `--ld-surface-sunken` #eef2f6 | 15.48:1 | 4.5:1 | primary text |
| light | `--ld-ink-600` #52667a | `--ld-surface-sunken` #eef2f6 | 5.27:1 | 4.5:1 | secondary text, labels |
| light | `--ld-ink-400` #5b6f84 | `--ld-surface-sunken` #eef2f6 | 4.61:1 | 4.5:1 | placeholder, metadata |
| light | `--ld-accent-text` #0a6e6d | `--ld-surface-sunken` #eef2f6 | 5.39:1 | 4.5:1 | links and teal text |
| light | `--ld-line-strong` #7b8ca0 | `--ld-surface-sunken` #eef2f6 | 3.06:1 | 3:1 | input and control borders (UI) |
| light | `--ld-focus` #0e7c7b | `--ld-surface-sunken` #eef2f6 | 4.46:1 | 3:1 | focus ring (UI) |
| light | `--ld-ink-900` #0b1b2b | `--ld-accent-soft` #e6f4f3 | 15.42:1 | 4.5:1 | primary text |
| light | `--ld-ink-600` #52667a | `--ld-accent-soft` #e6f4f3 | 5.25:1 | 4.5:1 | secondary text, labels |
| light | `--ld-ink-400` #5b6f84 | `--ld-accent-soft` #e6f4f3 | 4.59:1 | 4.5:1 | placeholder, metadata |
| light | `--ld-accent-text` #0a6e6d | `--ld-accent-soft` #e6f4f3 | 5.37:1 | 4.5:1 | links and teal text |
| light | `--ld-line-strong` #7b8ca0 | `--ld-accent-soft` #e6f4f3 | 3.05:1 | 3:1 | input and control borders (UI) |
| light | `--ld-focus` #0e7c7b | `--ld-accent-soft` #e6f4f3 | 4.44:1 | 3:1 | focus ring (UI) |
| light | `--ld-on-accent` #ffffff | `--ld-accent` #0e7c7b | 5.01:1 | 4.5:1 | primary button label |
| light | `--ld-on-accent` #ffffff | `--ld-accent-hover` #0a5f5e | 7.47:1 | 4.5:1 | primary button label, hover |
| light | `--ld-accent` #0e7c7b | `--ld-surface` #ffffff | 5.01:1 | 3:1 | the clear line, proven connector (UI) |
| light | `--ld-accent` #0e7c7b | `--ld-canvas` #f4f7fa | 4.66:1 | 3:1 | the clear line on the page (UI) |
| light | `--ld-nav-text` #c9d6e3 | `--ld-nav` #0b1b2b | 11.78:1 | 4.5:1 | navigation labels |
| light | `--ld-nav-active` #7dd3c8 | `--ld-nav` #0b1b2b | 9.97:1 | 4.5:1 | active navigation item |
| light | `--ld-st-matched-fg` #15803d | `--ld-st-matched-bg` #ecfdf3 | 4.76:1 | 4.5:1 | status chip: matched |
| light | `--ld-st-matched-fg` #15803d | `--ld-surface` #ffffff | 5.02:1 | 3:1 | status icon / rail node on a card: matched (UI) |
| light | `--ld-st-review-fg` #b45309 | `--ld-st-review-bg` #fff6e5 | 4.68:1 | 4.5:1 | status chip: review |
| light | `--ld-st-review-fg` #b45309 | `--ld-surface` #ffffff | 5.02:1 | 3:1 | status icon / rail node on a card: review (UI) |
| light | `--ld-st-exception-fg` #b42318 | `--ld-st-exception-bg` #fef1f0 | 5.97:1 | 4.5:1 | status chip: exception |
| light | `--ld-st-exception-fg` #b42318 | `--ld-surface` #ffffff | 6.57:1 | 3:1 | status icon / rail node on a card: exception (UI) |
| light | `--ld-st-claimed-fg` #6941c6 | `--ld-st-claimed-bg` #f4f0ff | 5.91:1 | 4.5:1 | status chip: claimed |
| light | `--ld-st-claimed-fg` #6941c6 | `--ld-surface` #ffffff | 6.62:1 | 3:1 | status icon / rail node on a card: claimed (UI) |
| light | `--ld-st-onchain-fg` #175cd3 | `--ld-st-onchain-bg` #eff4ff | 5.43:1 | 4.5:1 | status chip: onchain |
| light | `--ld-st-onchain-fg` #175cd3 | `--ld-surface` #ffffff | 5.99:1 | 3:1 | status icon / rail node on a card: onchain (UI) |
| light | `--ld-st-pending-fg` #475467 | `--ld-st-pending-bg` #f2f4f7 | 6.98:1 | 4.5:1 | status chip: pending |
| light | `--ld-st-pending-fg` #475467 | `--ld-surface` #ffffff | 7.69:1 | 3:1 | status icon / rail node on a card: pending (UI) |
| dark | `--ld-ink-900` #e6edf3 | `--ld-canvas` #0a1520 | 15.58:1 | 4.5:1 | primary text |
| dark | `--ld-ink-600` #9fb0c2 | `--ld-canvas` #0a1520 | 8.29:1 | 4.5:1 | secondary text, labels |
| dark | `--ld-ink-400` #8c9db0 | `--ld-canvas` #0a1520 | 6.63:1 | 4.5:1 | placeholder, metadata |
| dark | `--ld-accent-text` #2dd4bf | `--ld-canvas` #0a1520 | 9.89:1 | 4.5:1 | links and teal text |
| dark | `--ld-line-strong` #6a819c | `--ld-canvas` #0a1520 | 4.59:1 | 3:1 | input and control borders (UI) |
| dark | `--ld-focus` #2dd4bf | `--ld-canvas` #0a1520 | 9.89:1 | 3:1 | focus ring (UI) |
| dark | `--ld-ink-900` #e6edf3 | `--ld-surface` #0f1e2c | 14.31:1 | 4.5:1 | primary text |
| dark | `--ld-ink-600` #9fb0c2 | `--ld-surface` #0f1e2c | 7.62:1 | 4.5:1 | secondary text, labels |
| dark | `--ld-ink-400` #8c9db0 | `--ld-surface` #0f1e2c | 6.09:1 | 4.5:1 | placeholder, metadata |
| dark | `--ld-accent-text` #2dd4bf | `--ld-surface` #0f1e2c | 9.08:1 | 4.5:1 | links and teal text |
| dark | `--ld-line-strong` #6a819c | `--ld-surface` #0f1e2c | 4.21:1 | 3:1 | input and control borders (UI) |
| dark | `--ld-focus` #2dd4bf | `--ld-surface` #0f1e2c | 9.08:1 | 3:1 | focus ring (UI) |
| dark | `--ld-ink-900` #e6edf3 | `--ld-surface-sunken` #0c1824 | 15.17:1 | 4.5:1 | primary text |
| dark | `--ld-ink-600` #9fb0c2 | `--ld-surface-sunken` #0c1824 | 8.08:1 | 4.5:1 | secondary text, labels |
| dark | `--ld-ink-400` #8c9db0 | `--ld-surface-sunken` #0c1824 | 6.46:1 | 4.5:1 | placeholder, metadata |
| dark | `--ld-accent-text` #2dd4bf | `--ld-surface-sunken` #0c1824 | 9.63:1 | 4.5:1 | links and teal text |
| dark | `--ld-line-strong` #6a819c | `--ld-surface-sunken` #0c1824 | 4.47:1 | 3:1 | input and control borders (UI) |
| dark | `--ld-focus` #2dd4bf | `--ld-surface-sunken` #0c1824 | 9.63:1 | 3:1 | focus ring (UI) |
| dark | `--ld-ink-900` #e6edf3 | `--ld-accent-soft` #133741 | 10.77:1 | 4.5:1 | primary text |
| dark | `--ld-ink-600` #9fb0c2 | `--ld-accent-soft` #133741 | 5.73:1 | 4.5:1 | secondary text, labels |
| dark | `--ld-ink-400` #8c9db0 | `--ld-accent-soft` #133741 | 4.58:1 | 4.5:1 | placeholder, metadata |
| dark | `--ld-accent-text` #2dd4bf | `--ld-accent-soft` #133741 | 6.84:1 | 4.5:1 | links and teal text |
| dark | `--ld-line-strong` #6a819c | `--ld-accent-soft` #133741 | 3.17:1 | 3:1 | input and control borders (UI) |
| dark | `--ld-focus` #2dd4bf | `--ld-accent-soft` #133741 | 6.84:1 | 3:1 | focus ring (UI) |
| dark | `--ld-on-accent` #0a1520 | `--ld-accent` #2dd4bf | 9.89:1 | 4.5:1 | primary button label |
| dark | `--ld-on-accent` #0a1520 | `--ld-accent-hover` #5eead4 | 12.44:1 | 4.5:1 | primary button label, hover |
| dark | `--ld-accent` #2dd4bf | `--ld-surface` #0f1e2c | 9.08:1 | 3:1 | the clear line, proven connector (UI) |
| dark | `--ld-accent` #2dd4bf | `--ld-canvas` #0a1520 | 9.89:1 | 3:1 | the clear line on the page (UI) |
| dark | `--ld-nav-text` #c9d6e3 | `--ld-nav` #060e16 | 13.13:1 | 4.5:1 | navigation labels |
| dark | `--ld-nav-active` #7dd3c8 | `--ld-nav` #060e16 | 11.11:1 | 4.5:1 | active navigation item |
| dark | `--ld-st-matched-fg` #4ade80 | `--ld-st-matched-bg` #163536 | 7.55:1 | 4.5:1 | status chip: matched |
| dark | `--ld-st-matched-fg` #4ade80 | `--ld-surface` #0f1e2c | 9.70:1 | 3:1 | status icon / rail node on a card: matched (UI) |
| dark | `--ld-st-review-fg` #fbbf24 | `--ld-st-review-bg` #2b312b | 7.98:1 | 4.5:1 | status chip: review |
| dark | `--ld-st-review-fg` #fbbf24 | `--ld-surface` #0f1e2c | 10.13:1 | 3:1 | status icon / rail node on a card: review (UI) |
| dark | `--ld-st-exception-fg` #f97066 | `--ld-st-exception-bg` #2b2833 | 5.18:1 | 4.5:1 | status chip: exception |
| dark | `--ld-st-exception-fg` #f97066 | `--ld-surface` #0f1e2c | 6.07:1 | 3:1 | status icon / rail node on a card: exception (UI) |
| dark | `--ld-st-claimed-fg` #b39dfa | `--ld-st-claimed-bg` #232d45 | 5.95:1 | 4.5:1 | status chip: claimed |
| dark | `--ld-st-claimed-fg` #b39dfa | `--ld-surface` #0f1e2c | 7.34:1 | 3:1 | status icon / rail node on a card: claimed (UI) |
| dark | `--ld-st-onchain-fg` #84adff | `--ld-st-onchain-bg` #1d2f45 | 6.09:1 | 4.5:1 | status chip: onchain |
| dark | `--ld-st-onchain-fg` #84adff | `--ld-surface` #0f1e2c | 7.57:1 | 3:1 | status icon / rail node on a card: onchain (UI) |
| dark | `--ld-st-pending-fg` #a3b1c2 | `--ld-st-pending-bg` #21303e | 6.18:1 | 4.5:1 | status chip: pending |
| dark | `--ld-st-pending-fg` #a3b1c2 | `--ld-surface` #0f1e2c | 7.75:1 | 3:1 | status icon / rail node on a card: pending (UI) |
