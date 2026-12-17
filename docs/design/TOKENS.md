# Clearline design tokens

ledger-grade part 9: the blue scheme. One set of CSS custom properties (`--cl-*`) in `src/app/globals.css` drives the
whole app in both themes: the merchant workspace, the platform console and Control pages, sign-in, invitation, the
second step (MFA), Security, the Verify page and the trade screens. **To change the scheme, change the three token blocks
in that one file** (light, dark, and the dark block repeated for `prefers-color-scheme`), then run
`npx vitest run tests/design-tokens.test.ts tests/no-raw-colours.test.ts` and update the tables below from its output.

Light is the default. Dark applies through `data-theme="dark"` on `<html>` (the `clearline_theme` cookie, read on the
server) or, when nothing is stored, through `prefers-color-scheme`.

## The scheme

- **Brand.** A deep navy (`--cl-brand`, #0b1f3a) for the header and the primary surfaces, with white text
  (`--cl-on-brand`) and a lighter on-navy blue (`--cl-brand-accent`, #60a5fa) for the header stripe and the active
  menu tab inside the navy header. A clear primary blue (`--cl-accent` / `--cl-strong`: #1d4ed8 light, #60a5fa dark)
  for buttons, links, the focus ring and the active tab of the merchant menu. A soft blue tint (`--cl-tint`) for
  selected rows, the active row of a table, the selected option of the command palette and other highlights.
- **Neutrals.** Cool blue-greys for the page, panels, sunken areas, borders and secondary text. Body text is a navy
  ink (#0f1b2d); nothing is pure black.
- **Status.** Matched / verified teal-green (`st-matched`), needs review amber (`st-review`), exception red
  (`st-exception`), approved violet (`st-approved`), awaiting evidence grey (`st-awaiting`, dashed border), matched
  with a difference petrol (`st-diff`). Evidence: none grey, imported cyan, two-person teal, bank-authenticated violet
  (reserved). None of them is the brand blue, and every badge (StatusBadge, EvidenceBadge, MemberStatus) is colour +
  icon + word, never colour alone.
- **Notices.** The pilot / staging banner and the "Test mode · illustrative data" chip use `--cl-notice-fg` on
  `--cl-notice-bg` (amber), so they stay clearly visible next to the navy header in both themes.
- **White label.** A provider's own theme (`safeTheme`, `src/lib/clearline/merchant/theme.ts`) still paints the merchant
  header for that provider's merchants: its colours are validated and the header text is white or navy ink, whichever
  reaches 4.5:1, or the theme falls back to Clearline's navy. With no provider theme (and on every Clearline page) the
  header uses the tokens (`themeVars`), so it follows the theme. The fictional test-world themes (Northwind #1F4E79,
  Provider P #4338CA, Kestrel #3730A3) are checked at 4.5:1 or more by `tests/no-raw-colours.test.ts`.
- The Control (`control.module.css`) and merchant (`merchant.module.css`) stylesheets keep their own local names
  (`--paper`, `--ink`, `--muted`, `--green`, `--oxblood`...), and the older pages keep `--canvas`, `--panel`, `--text`,
  `--accent`... (in `globals.css`); each of them only points at a `--cl-*` token.

## Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--cl-bg` | #f3f6fa | #0b1422 | page background (cool blue-grey) |
| `--cl-surface` | #ffffff | #111c2d | panels, cards, tables, inputs |
| `--cl-sunk` | #e8edf4 | #16243a | table headers, hover, code |
| `--cl-tint` | #e2ebfc | #142b50 | soft blue: selected rows and highlights |
| `--cl-text` | #0f1b2d | #e6ecf5 | body text (navy ink, never pure black) |
| `--cl-muted` | #4a5872 | #a6b3c7 | secondary text |
| `--cl-border` | #d5dde8 | #24324a | decorative hairline |
| `--cl-border-strong` | #73839d | #66789a | input and control borders |
| `--cl-focus` | #1d4ed8 | #60a5fa | focus outline |
| `--cl-accent` | #1d4ed8 | #60a5fa | primary blue: links, active tab, accent |
| `--cl-accent-hover` | #1e40af | #93c5fd | primary button hover |
| `--cl-on-accent` | #ffffff | #0b1f3a | text on the primary blue |
| `--cl-strong` | #1d4ed8 | #60a5fa | primary button fill |
| `--cl-on-strong` | #ffffff | #0b1f3a | text on a primary button |
| `--cl-brand` | #0b1f3a | #0e2747 | deep navy: header and primary surfaces |
| `--cl-on-brand` | #ffffff | #ffffff | text on the navy |
| `--cl-on-brand-muted` | #b8c6db | #b8c6db | secondary text on the navy |
| `--cl-brand-accent` | #60a5fa | #60a5fa | blue on the navy: active tab, header stripe |
| `--cl-notice-fg` | #5b21b6 | #c4b5fd | pilot banner and test-mode chip text |
| `--cl-notice-bg` | #f3eefe | #231d45 | pilot banner and test-mode chip fill |
| `--cl-qr-bg` | #ffffff | #ffffff | QR code quiet zone (white in both themes, for scanners) |
| `--cl-st-matched-fg` | #0858b0 | #8cc0ff | status badge |
| `--cl-st-matched-bg` | #e8f2fd | #1b2e5a | status badge |
| `--cl-st-diff-fg` | #0c5c70 | #6cc8de | status badge |
| `--cl-st-diff-bg` | #e1f1f6 | #0c2630 | status badge |
| `--cl-st-review-fg` | #0e1525 | #ffb27a | status badge |
| `--cl-st-review-bg` | #fff1e6 | #1a2347 | status badge |
| `--cl-st-exception-fg` | #9a1b1b | #ff958c | status badge |
| `--cl-st-exception-bg` | #fae8e8 | #33161a | status badge |
| `--cl-st-approved-fg` | #5b21b6 | #c4b5fd | status badge |
| `--cl-st-approved-bg` | #f0e9fc | #241a40 | status badge |
| `--cl-st-awaiting-fg` | #4a5466 | #b6bdc9 | status badge |
| `--cl-st-awaiting-bg` | #eceff3 | #1e2636 | status badge |
| `--cl-ev-none-fg` | #4a5466 | #b6bdc9 | evidence badge |
| `--cl-ev-none-bg` | #eceff3 | #1e2636 | evidence badge |
| `--cl-ev-imported-fg` | #155e75 | #67cfe6 | evidence badge |
| `--cl-ev-imported-bg` | #e0f2f7 | #0b2833 | evidence badge |
| `--cl-ev-two-person-fg` | #3730a3 | #a5b4fc | evidence badge |
| `--cl-ev-two-person-bg` | #eef0fd | #1e1f4a | evidence badge |
| `--cl-ev-bank-fg` | #5b21b6 | #c4b5fd | evidence badge |
| `--cl-ev-bank-bg` | #f0e9fc | #241a40 | evidence badge |
| `--cl-shadow` | 0 8px 28px rgba(11, 31, 58, 0.14) | 0 8px 28px rgba(2, 6, 14, 0.6) | dialogs, menus, auth card |
| `--cl-scrim` | rgba(11, 31, 58, 0.45) | rgba(2, 6, 14, 0.6) | behind a dialog |

Non-colour tokens: `--cl-font-ui` (Inter 400/500/600), `--cl-font-mono` (JetBrains Mono 400/500), `--cl-dur` 150 ms,
`--cl-dur-fast` 100 ms, `--cl-dur-slow` 200 ms, `--cl-ease`, `--cl-row-h` 32 px, `--cl-radius` 6 px.
Under `prefers-reduced-motion: reduce` every transition and animation is switched off.

Status tokens: `st-matched` (Matched), `st-diff` (Matched with difference), `st-review` (Needs review), `st-exception`
(Exception), `st-approved` (Approved), `st-awaiting` (Awaiting evidence). Evidence: `ev-none`, `ev-imported`,
`ev-two-person` (imported, second-person confirmed), `ev-bank` (bank-authenticated, reserved).

## No raw colours

`tests/no-raw-colours.test.ts` scans every `.css`, `.ts` and `.tsx` file under `src/` (comments ignored) and fails on a
hex colour, `rgb()`/`rgba()`, `hsl()`/`hsla()` or a named colour used as a CSS value anywhere except the token blocks of
`src/app/globals.css` and these exceptions, each unavoidable:

| File | Why it keeps literal colours |
|---|---|
| `src/styles/azure-tokens.css` | The Clearline Azure token file (master prompt v2, Part C; not yet imported by the app). Every colour in it is a token; `tests/azure-tokens.test.ts` checks each pair's contrast, `docs/design/AZURE.md` records the ratios, and `tests/palette-lint.test.ts` forbids green, teal and brown. |
| `src/app/clearline/tokens.css` | Token file of the legacy synthetic `/clearline` console: a verbatim copy of the website's own tokens (already "Midnight & Electric Blue"), guarded by `tests/browser/clearline-console.spec.ts`. |
| `src/lib/clearline/merchant/theme.ts` | The contrast check of a provider's theme needs numbers. `CLEARLINE_THEME` (#0B1F3A / #FFFFFF / #60A5FA) and `DARK_INK` (#0F1B2D) are the light `--cl-brand`, `--cl-on-brand`, `--cl-brand-accent` and `--cl-text` values, and the test fails if they drift from `globals.css`. On the page the Clearline header uses the tokens themselves. |
| `src/server/merchant-seed.ts` | The fictional provider's white-label theme (Northwind), stored as data the way a provider's would be. |
| `src/lib/clearline/demo/world.ts` | The demo provider's white-label theme and its placeholder logo SVG (data). |
| `src/app/pay/[publicId]/page.tsx` | The QR code library takes literal colours, and a QR code must stay dark on white in both themes for scanners (its quiet zone is `--cl-qr-bg`). |
| `src/lib/clearline/merchant/reconstruct/render.ts` | A self-contained HTML export, opened offline without the app's stylesheet. |
| `src/server/access-review.ts`, `src/server/merchant-ui.ts`, `src/lib/clearline/exports/month-end-pack.ts`, `src/lib/clearline/merchant-cases/pdf.ts`, `src/lib/payments/pdf.ts` | PDFs drawn with pdf-lib `rgb()`: no CSS. |

SVG icons use `currentColor`, so they take the colour of their badge or button. There are no e-mail templates with
colours in `src/`.

## Contrast pairs

Ratios are WCAG 2.x contrast, computed from these hex values. `tests/design-tokens.test.ts` recomputes every row from
`globals.css`, fails below 4.5:1 for text or 3:1 for UI, and fails if this table drifts from the CSS. `--cl-border`
(hairline) is a decorative divider, never the only boundary of a control, so it has no minimum. Inside the navy header
the focus ring is `--cl-on-brand` (white); inside a provider's header it is the provider's header text colour.

| Theme | Foreground | Background | Ratio | Minimum | Use |
|---|---|---|---|---|---|
| light | `--cl-text` #0f1b2d | `--cl-bg` #f3f6fa | 15.95:1 | 4.5:1 | body text |
| light | `--cl-muted` #4a5872 | `--cl-bg` #f3f6fa | 6.61:1 | 4.5:1 | secondary text |
| light | `--cl-accent` #1d4ed8 | `--cl-bg` #f3f6fa | 6.18:1 | 4.5:1 | links and accent text |
| light | `--cl-border-strong` #73839d | `--cl-bg` #f3f6fa | 3.55:1 | 3:1 | input and control borders (UI) |
| light | `--cl-focus` #1d4ed8 | `--cl-bg` #f3f6fa | 6.18:1 | 3:1 | focus outline (UI) |
| light | `--cl-text` #0f1b2d | `--cl-surface` #ffffff | 17.28:1 | 4.5:1 | body text |
| light | `--cl-muted` #4a5872 | `--cl-surface` #ffffff | 7.17:1 | 4.5:1 | secondary text |
| light | `--cl-accent` #1d4ed8 | `--cl-surface` #ffffff | 6.70:1 | 4.5:1 | links and accent text |
| light | `--cl-border-strong` #73839d | `--cl-surface` #ffffff | 3.84:1 | 3:1 | input and control borders (UI) |
| light | `--cl-focus` #1d4ed8 | `--cl-surface` #ffffff | 6.70:1 | 3:1 | focus outline (UI) |
| light | `--cl-text` #0f1b2d | `--cl-sunk` #e8edf4 | 14.69:1 | 4.5:1 | body text |
| light | `--cl-muted` #4a5872 | `--cl-sunk` #e8edf4 | 6.09:1 | 4.5:1 | secondary text |
| light | `--cl-accent` #1d4ed8 | `--cl-sunk` #e8edf4 | 5.70:1 | 4.5:1 | links and accent text |
| light | `--cl-border-strong` #73839d | `--cl-sunk` #e8edf4 | 3.27:1 | 3:1 | input and control borders (UI) |
| light | `--cl-focus` #1d4ed8 | `--cl-sunk` #e8edf4 | 5.70:1 | 3:1 | focus outline (UI) |
| light | `--cl-text` #0f1b2d | `--cl-tint` #e2ebfc | 14.42:1 | 4.5:1 | body text |
| light | `--cl-muted` #4a5872 | `--cl-tint` #e2ebfc | 5.98:1 | 4.5:1 | secondary text |
| light | `--cl-accent` #1d4ed8 | `--cl-tint` #e2ebfc | 5.59:1 | 4.5:1 | links and accent text |
| light | `--cl-border-strong` #73839d | `--cl-tint` #e2ebfc | 3.21:1 | 3:1 | input and control borders (UI) |
| light | `--cl-focus` #1d4ed8 | `--cl-tint` #e2ebfc | 5.59:1 | 3:1 | focus outline (UI) |
| light | `--cl-on-accent` #ffffff | `--cl-accent` #1d4ed8 | 6.70:1 | 4.5:1 | text on an accent button |
| light | `--cl-on-accent` #ffffff | `--cl-accent-hover` #1e40af | 8.72:1 | 4.5:1 | text on a hovered primary button |
| light | `--cl-on-strong` #ffffff | `--cl-strong` #1d4ed8 | 6.70:1 | 4.5:1 | text on a primary button |
| light | `--cl-strong` #1d4ed8 | `--cl-bg` #f3f6fa | 6.18:1 | 3:1 | primary button against the page (UI) |
| light | `--cl-strong` #1d4ed8 | `--cl-surface` #ffffff | 6.70:1 | 3:1 | primary button in a panel (UI) |
| light | `--cl-on-strong` #ffffff | `--cl-st-exception-fg` #9a1b1b | 8.25:1 | 4.5:1 | text on a reject (danger) button |
| light | `--cl-on-brand` #ffffff | `--cl-brand` #0b1f3a | 16.52:1 | 4.5:1 | header text, links and focus ring on the navy |
| light | `--cl-on-brand-muted` #b8c6db | `--cl-brand` #0b1f3a | 9.55:1 | 4.5:1 | secondary header text and menu tabs on the navy |
| light | `--cl-brand-accent` #60a5fa | `--cl-brand` #0b1f3a | 6.50:1 | 3:1 | active menu tab marker and stripe on the navy (UI) |
| light | `--cl-notice-fg` #5b21b6 | `--cl-notice-bg` #f3eefe | 7.90:1 | 4.5:1 | pilot banner and test-mode chip |
| light | `--cl-notice-fg` #5b21b6 | `--cl-surface` #ffffff | 8.98:1 | 3:1 | test-mode chip border against a panel (UI) |
| light | `--cl-accent` #1d4ed8 | `--cl-notice-bg` #f3eefe | 5.89:1 | 4.5:1 | a link inside a notice |
| light | `--cl-st-matched-fg` #0858b0 | `--cl-st-matched-bg` #e8f2fd | 6.12:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-st-matched-fg` #0858b0 | `--cl-surface` #ffffff | 6.92:1 | 4.5:1 | status text in a panel |
| light | `--cl-st-matched-fg` #0858b0 | `--cl-bg` #f3f6fa | 6.39:1 | 4.5:1 | status text on the page |
| light | `--cl-st-matched-fg` #0858b0 | `--cl-tint` #e2ebfc | 5.78:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-st-matched-bg` #e8f2fd | 5.92:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-st-diff-fg` #0c5c70 | `--cl-st-diff-bg` #e1f1f6 | 6.51:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-st-diff-fg` #0c5c70 | `--cl-surface` #ffffff | 7.55:1 | 4.5:1 | status text in a panel |
| light | `--cl-st-diff-fg` #0c5c70 | `--cl-bg` #f3f6fa | 6.97:1 | 4.5:1 | status text on the page |
| light | `--cl-st-diff-fg` #0c5c70 | `--cl-tint` #e2ebfc | 6.30:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-st-diff-bg` #e1f1f6 | 5.78:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-st-review-fg` #0e1525 | `--cl-st-review-bg` #fff1e6 | 16.46:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-st-review-fg` #0e1525 | `--cl-surface` #ffffff | 18.22:1 | 4.5:1 | status text in a panel |
| light | `--cl-st-review-fg` #0e1525 | `--cl-bg` #f3f6fa | 16.81:1 | 4.5:1 | status text on the page |
| light | `--cl-st-review-fg` #0e1525 | `--cl-tint` #e2ebfc | 15.20:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-st-review-bg` #fff1e6 | 6.06:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-st-exception-fg` #9a1b1b | `--cl-st-exception-bg` #fae8e8 | 6.98:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-st-exception-fg` #9a1b1b | `--cl-surface` #ffffff | 8.25:1 | 4.5:1 | status text in a panel |
| light | `--cl-st-exception-fg` #9a1b1b | `--cl-bg` #f3f6fa | 7.61:1 | 4.5:1 | status text on the page |
| light | `--cl-st-exception-fg` #9a1b1b | `--cl-tint` #e2ebfc | 6.88:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-st-exception-bg` #fae8e8 | 5.67:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-st-approved-fg` #5b21b6 | `--cl-st-approved-bg` #f0e9fc | 7.60:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-st-approved-fg` #5b21b6 | `--cl-surface` #ffffff | 8.98:1 | 4.5:1 | status text in a panel |
| light | `--cl-st-approved-fg` #5b21b6 | `--cl-bg` #f3f6fa | 8.29:1 | 4.5:1 | status text on the page |
| light | `--cl-st-approved-fg` #5b21b6 | `--cl-tint` #e2ebfc | 7.50:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-st-approved-bg` #f0e9fc | 5.67:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-st-awaiting-fg` #4a5466 | `--cl-st-awaiting-bg` #eceff3 | 6.62:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-st-awaiting-fg` #4a5466 | `--cl-surface` #ffffff | 7.63:1 | 4.5:1 | status text in a panel |
| light | `--cl-st-awaiting-fg` #4a5466 | `--cl-bg` #f3f6fa | 7.04:1 | 4.5:1 | status text on the page |
| light | `--cl-st-awaiting-fg` #4a5466 | `--cl-tint` #e2ebfc | 6.37:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-st-awaiting-bg` #eceff3 | 5.81:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-ev-none-fg` #4a5466 | `--cl-ev-none-bg` #eceff3 | 6.62:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-ev-none-fg` #4a5466 | `--cl-surface` #ffffff | 7.63:1 | 4.5:1 | status text in a panel |
| light | `--cl-ev-none-fg` #4a5466 | `--cl-bg` #f3f6fa | 7.04:1 | 4.5:1 | status text on the page |
| light | `--cl-ev-none-fg` #4a5466 | `--cl-tint` #e2ebfc | 6.37:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-ev-none-bg` #eceff3 | 5.81:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-ev-imported-fg` #155e75 | `--cl-ev-imported-bg` #e0f2f7 | 6.30:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-ev-imported-fg` #155e75 | `--cl-surface` #ffffff | 7.27:1 | 4.5:1 | status text in a panel |
| light | `--cl-ev-imported-fg` #155e75 | `--cl-bg` #f3f6fa | 6.70:1 | 4.5:1 | status text on the page |
| light | `--cl-ev-imported-fg` #155e75 | `--cl-tint` #e2ebfc | 6.06:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-ev-imported-bg` #e0f2f7 | 5.81:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-ev-two-person-fg` #3730a3 | `--cl-ev-two-person-bg` #eef0fd | 8.76:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-ev-two-person-fg` #3730a3 | `--cl-surface` #ffffff | 9.93:1 | 4.5:1 | status text in a panel |
| light | `--cl-ev-two-person-fg` #3730a3 | `--cl-bg` #f3f6fa | 9.16:1 | 4.5:1 | status text on the page |
| light | `--cl-ev-two-person-fg` #3730a3 | `--cl-tint` #e2ebfc | 8.29:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-ev-two-person-bg` #eef0fd | 5.91:1 | 4.5:1 | a link inside a status callout |
| light | `--cl-ev-bank-fg` #5b21b6 | `--cl-ev-bank-bg` #f0e9fc | 7.60:1 | 4.5:1 | badge word and icon on its tint |
| light | `--cl-ev-bank-fg` #5b21b6 | `--cl-surface` #ffffff | 8.98:1 | 4.5:1 | status text in a panel |
| light | `--cl-ev-bank-fg` #5b21b6 | `--cl-bg` #f3f6fa | 8.29:1 | 4.5:1 | status text on the page |
| light | `--cl-ev-bank-fg` #5b21b6 | `--cl-tint` #e2ebfc | 7.50:1 | 4.5:1 | status text in a selected row |
| light | `--cl-accent` #1d4ed8 | `--cl-ev-bank-bg` #f0e9fc | 5.67:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-text` #e6ecf5 | `--cl-bg` #0b1422 | 15.55:1 | 4.5:1 | body text |
| dark | `--cl-muted` #a6b3c7 | `--cl-bg` #0b1422 | 8.70:1 | 4.5:1 | secondary text |
| dark | `--cl-accent` #60a5fa | `--cl-bg` #0b1422 | 7.26:1 | 4.5:1 | links and accent text |
| dark | `--cl-border-strong` #66789a | `--cl-bg` #0b1422 | 4.15:1 | 3:1 | input and control borders (UI) |
| dark | `--cl-focus` #60a5fa | `--cl-bg` #0b1422 | 7.26:1 | 3:1 | focus outline (UI) |
| dark | `--cl-text` #e6ecf5 | `--cl-surface` #111c2d | 14.40:1 | 4.5:1 | body text |
| dark | `--cl-muted` #a6b3c7 | `--cl-surface` #111c2d | 8.06:1 | 4.5:1 | secondary text |
| dark | `--cl-accent` #60a5fa | `--cl-surface` #111c2d | 6.73:1 | 4.5:1 | links and accent text |
| dark | `--cl-border-strong` #66789a | `--cl-surface` #111c2d | 3.84:1 | 3:1 | input and control borders (UI) |
| dark | `--cl-focus` #60a5fa | `--cl-surface` #111c2d | 6.73:1 | 3:1 | focus outline (UI) |
| dark | `--cl-text` #e6ecf5 | `--cl-sunk` #16243a | 13.12:1 | 4.5:1 | body text |
| dark | `--cl-muted` #a6b3c7 | `--cl-sunk` #16243a | 7.34:1 | 4.5:1 | secondary text |
| dark | `--cl-accent` #60a5fa | `--cl-sunk` #16243a | 6.13:1 | 4.5:1 | links and accent text |
| dark | `--cl-border-strong` #66789a | `--cl-sunk` #16243a | 3.50:1 | 3:1 | input and control borders (UI) |
| dark | `--cl-focus` #60a5fa | `--cl-sunk` #16243a | 6.13:1 | 3:1 | focus outline (UI) |
| dark | `--cl-text` #e6ecf5 | `--cl-tint` #142b50 | 11.86:1 | 4.5:1 | body text |
| dark | `--cl-muted` #a6b3c7 | `--cl-tint` #142b50 | 6.64:1 | 4.5:1 | secondary text |
| dark | `--cl-accent` #60a5fa | `--cl-tint` #142b50 | 5.54:1 | 4.5:1 | links and accent text |
| dark | `--cl-border-strong` #66789a | `--cl-tint` #142b50 | 3.16:1 | 3:1 | input and control borders (UI) |
| dark | `--cl-focus` #60a5fa | `--cl-tint` #142b50 | 5.54:1 | 3:1 | focus outline (UI) |
| dark | `--cl-on-accent` #0b1f3a | `--cl-accent` #60a5fa | 6.50:1 | 4.5:1 | text on an accent button |
| dark | `--cl-on-accent` #0b1f3a | `--cl-accent-hover` #93c5fd | 9.16:1 | 4.5:1 | text on a hovered primary button |
| dark | `--cl-on-strong` #0b1f3a | `--cl-strong` #60a5fa | 6.50:1 | 4.5:1 | text on a primary button |
| dark | `--cl-strong` #60a5fa | `--cl-bg` #0b1422 | 7.26:1 | 3:1 | primary button against the page (UI) |
| dark | `--cl-strong` #60a5fa | `--cl-surface` #111c2d | 6.73:1 | 3:1 | primary button in a panel (UI) |
| dark | `--cl-on-strong` #0b1f3a | `--cl-st-exception-fg` #ff958c | 7.81:1 | 4.5:1 | text on a reject (danger) button |
| dark | `--cl-on-brand` #ffffff | `--cl-brand` #0e2747 | 15.00:1 | 4.5:1 | header text, links and focus ring on the navy |
| dark | `--cl-on-brand-muted` #b8c6db | `--cl-brand` #0e2747 | 8.67:1 | 4.5:1 | secondary header text and menu tabs on the navy |
| dark | `--cl-brand-accent` #60a5fa | `--cl-brand` #0e2747 | 5.90:1 | 3:1 | active menu tab marker and stripe on the navy (UI) |
| dark | `--cl-notice-fg` #c4b5fd | `--cl-notice-bg` #231d45 | 8.53:1 | 4.5:1 | pilot banner and test-mode chip |
| dark | `--cl-notice-fg` #c4b5fd | `--cl-surface` #111c2d | 9.26:1 | 3:1 | test-mode chip border against a panel (UI) |
| dark | `--cl-accent` #60a5fa | `--cl-notice-bg` #231d45 | 6.20:1 | 4.5:1 | a link inside a notice |
| dark | `--cl-st-matched-fg` #8cc0ff | `--cl-st-matched-bg` #1b2e5a | 7.00:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-st-matched-fg` #8cc0ff | `--cl-surface` #111c2d | 9.04:1 | 4.5:1 | status text in a panel |
| dark | `--cl-st-matched-fg` #8cc0ff | `--cl-bg` #0b1422 | 9.76:1 | 4.5:1 | status text on the page |
| dark | `--cl-st-matched-fg` #8cc0ff | `--cl-tint` #142b50 | 7.44:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-st-matched-bg` #1b2e5a | 5.21:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-st-diff-fg` #6cc8de | `--cl-st-diff-bg` #0c2630 | 8.20:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-st-diff-fg` #6cc8de | `--cl-surface` #111c2d | 8.92:1 | 4.5:1 | status text in a panel |
| dark | `--cl-st-diff-fg` #6cc8de | `--cl-bg` #0b1422 | 9.63:1 | 4.5:1 | status text on the page |
| dark | `--cl-st-diff-fg` #6cc8de | `--cl-tint` #142b50 | 7.35:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-st-diff-bg` #0c2630 | 6.18:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-st-review-fg` #ffb27a | `--cl-st-review-bg` #1a2347 | 8.65:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-st-review-fg` #ffb27a | `--cl-surface` #111c2d | 9.69:1 | 4.5:1 | status text in a panel |
| dark | `--cl-st-review-fg` #ffb27a | `--cl-bg` #0b1422 | 10.46:1 | 4.5:1 | status text on the page |
| dark | `--cl-st-review-fg` #ffb27a | `--cl-tint` #142b50 | 7.98:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-st-review-bg` #1a2347 | 6.01:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-st-exception-fg` #ff958c | `--cl-st-exception-bg` #33161a | 7.82:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-st-exception-fg` #ff958c | `--cl-surface` #111c2d | 8.09:1 | 4.5:1 | status text in a panel |
| dark | `--cl-st-exception-fg` #ff958c | `--cl-bg` #0b1422 | 8.73:1 | 4.5:1 | status text on the page |
| dark | `--cl-st-exception-fg` #ff958c | `--cl-tint` #142b50 | 6.66:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-st-exception-bg` #33161a | 6.50:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-st-approved-fg` #c4b5fd | `--cl-st-approved-bg` #241a40 | 8.77:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-st-approved-fg` #c4b5fd | `--cl-surface` #111c2d | 9.26:1 | 4.5:1 | status text in a panel |
| dark | `--cl-st-approved-fg` #c4b5fd | `--cl-bg` #0b1422 | 10.00:1 | 4.5:1 | status text on the page |
| dark | `--cl-st-approved-fg` #c4b5fd | `--cl-tint` #142b50 | 7.63:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-st-approved-bg` #241a40 | 6.37:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-st-awaiting-fg` #b6bdc9 | `--cl-st-awaiting-bg` #1e2636 | 8.02:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-st-awaiting-fg` #b6bdc9 | `--cl-surface` #111c2d | 9.05:1 | 4.5:1 | status text in a panel |
| dark | `--cl-st-awaiting-fg` #b6bdc9 | `--cl-bg` #0b1422 | 9.77:1 | 4.5:1 | status text on the page |
| dark | `--cl-st-awaiting-fg` #b6bdc9 | `--cl-tint` #142b50 | 7.45:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-st-awaiting-bg` #1e2636 | 5.96:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-ev-none-fg` #b6bdc9 | `--cl-ev-none-bg` #1e2636 | 8.02:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-ev-none-fg` #b6bdc9 | `--cl-surface` #111c2d | 9.05:1 | 4.5:1 | status text in a panel |
| dark | `--cl-ev-none-fg` #b6bdc9 | `--cl-bg` #0b1422 | 9.77:1 | 4.5:1 | status text on the page |
| dark | `--cl-ev-none-fg` #b6bdc9 | `--cl-tint` #142b50 | 7.45:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-ev-none-bg` #1e2636 | 5.96:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-ev-imported-fg` #67cfe6 | `--cl-ev-imported-bg` #0b2833 | 8.53:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-ev-imported-fg` #67cfe6 | `--cl-surface` #111c2d | 9.48:1 | 4.5:1 | status text in a panel |
| dark | `--cl-ev-imported-fg` #67cfe6 | `--cl-bg` #0b1422 | 10.24:1 | 4.5:1 | status text on the page |
| dark | `--cl-ev-imported-fg` #67cfe6 | `--cl-tint` #142b50 | 7.81:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-ev-imported-bg` #0b2833 | 6.05:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-ev-two-person-fg` #a5b4fc | `--cl-ev-two-person-bg` #1e1f4a | 7.80:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-ev-two-person-fg` #a5b4fc | `--cl-surface` #111c2d | 8.58:1 | 4.5:1 | status text in a panel |
| dark | `--cl-ev-two-person-fg` #a5b4fc | `--cl-bg` #0b1422 | 9.26:1 | 4.5:1 | status text on the page |
| dark | `--cl-ev-two-person-fg` #a5b4fc | `--cl-tint` #142b50 | 7.06:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-ev-two-person-bg` #1e1f4a | 6.12:1 | 4.5:1 | a link inside a status callout |
| dark | `--cl-ev-bank-fg` #c4b5fd | `--cl-ev-bank-bg` #241a40 | 8.77:1 | 4.5:1 | badge word and icon on its tint |
| dark | `--cl-ev-bank-fg` #c4b5fd | `--cl-surface` #111c2d | 9.26:1 | 4.5:1 | status text in a panel |
| dark | `--cl-ev-bank-fg` #c4b5fd | `--cl-bg` #0b1422 | 10.00:1 | 4.5:1 | status text on the page |
| dark | `--cl-ev-bank-fg` #c4b5fd | `--cl-tint` #142b50 | 7.63:1 | 4.5:1 | status text in a selected row |
| dark | `--cl-accent` #60a5fa | `--cl-ev-bank-bg` #241a40 | 6.37:1 | 4.5:1 | a link inside a status callout |

### Pairs adjusted while choosing the blue scheme

- `--cl-tint` (dark): #16305a gave `--cl-border-strong` 2.94:1 on it; darkened to #142b50 (3.16:1).
- The primary blue #1d4ed8 on the navy is only 2.46:1, so inside the navy header the active menu tab, the stripe and
  the focus ring use `--cl-brand-accent` #60a5fa (6.50:1 light, 5.90:1 dark) and white (16.52:1 / 15.00:1); #1d4ed8
  is used on light surfaces only (6.18:1 on the page).
- Old faint text (`--text-3` #8a8d94, about 3.3:1 on white) on the older pages now points at `--cl-muted`.
- `--cl-ev-imported` moved from blue (#1d4c78) to cyan (#155e75) and `--cl-st-approved` from indigo (#4535a6) to
  violet (#5b21b6), so neither reads as the brand blue.

## Spacing and type (UX 1)

Non-colour tokens in the second `:root` block of `src/app/globals.css` (the same in both themes). New and changed CSS
uses these instead of raw pixel values; older rules move onto them as they are touched.

- **Spacing, an 8-pt grid:** `--cl-space-1` 8px, `-2` 16px, `-3` 24px, `-4` 32px, `-5` 40px, `-6` 48px, `-8` 64px, and
  `--cl-space-half` 4px for icon gaps and badge padding only.
- **Type scale:** `--cl-fs-xs` 12px (badges, small print), `-sm` 13px (secondary text, table meta), `-base` 14px (body,
  tables), `-md` 16px (menu sections, lead text), `-lg` 20px (section headings), `-xl` 24px, `-2xl` 32px (page titles).
  Line heights `--cl-lh-tight` 1.25 for headings and `--cl-lh-body` 1.5 for text.
- **Radius:** `--cl-radius` 6px (controls), `--cl-radius-lg` 8px (cards, menus).

## Navigation (UX 1)

The merchant menu has six sections (Inbox, Payments, Close, Uploads, Reports, Settings; `merchantNavGroups` in
`src/server/merchant-nav.ts`). A section with one page is a plain link; a section with several opens a small menu
(native `<details>`: Enter, Space or click; Escape or a click elsewhere closes it), and the current section's pages are
the second row (`data-testid="section-nav"`). Every page keeps its address and label, and the command palette (⌘K)
still lists every page. A provider console or a single-page role keeps a flat menu.
