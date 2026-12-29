/**
 * v1 design-fluid (blue scheme, ledger-grade part 9): every foreground/background pair of the --cl-* tokens that the
 * interface uses, with the minimum WCAG 2.2 contrast it must meet (4.5:1 text, 3:1 UI and large text).
 * tests/design-tokens.test.ts recomputes each from the hex values in src/app/globals.css, in both themes, and checks
 * docs/design/TOKENS.md records the same ratios.
 */
export interface TokenPair { fg: string; bg: string; min: 4.5 | 3; use: string }

/** Every surface text sits on: the page, panels, sunken areas and the soft blue selection tint. */
const SURFACES = ["bg", "surface", "sunk", "tint"] as const;
const STATUS = ["st-matched", "st-diff", "st-review", "st-exception", "st-approved", "st-awaiting", "ev-none", "ev-imported", "ev-two-person", "ev-bank"] as const;

export const TOKEN_PAIRS: readonly TokenPair[] = [
  ...SURFACES.flatMap((s): TokenPair[] => [
    { fg: "text", bg: s, min: 4.5, use: "body text" },
    { fg: "muted", bg: s, min: 4.5, use: "secondary text" },
    { fg: "accent", bg: s, min: 4.5, use: "links and accent text" },
    { fg: "border-strong", bg: s, min: 3, use: "input and control borders (UI)" },
    { fg: "focus", bg: s, min: 3, use: "focus outline (UI)" },
  ]),
  { fg: "on-accent", bg: "accent", min: 4.5, use: "text on an accent button" },
  { fg: "on-accent", bg: "accent-hover", min: 4.5, use: "text on a hovered primary button" },
  { fg: "on-strong", bg: "strong", min: 4.5, use: "text on a primary button" },
  { fg: "strong", bg: "bg", min: 3, use: "primary button against the page (UI)" },
  { fg: "strong", bg: "surface", min: 3, use: "primary button in a panel (UI)" },
  { fg: "on-strong", bg: "st-exception-fg", min: 4.5, use: "text on a reject (danger) button" },
  { fg: "on-brand", bg: "brand", min: 4.5, use: "header text, links and focus ring on the navy" },
  { fg: "on-brand-muted", bg: "brand", min: 4.5, use: "secondary header text and menu tabs on the navy" },
  { fg: "brand-accent", bg: "brand", min: 3, use: "active menu tab marker and stripe on the navy (UI)" },
  { fg: "site-white", bg: "site-black", min: 4.5, use: "sign-in panel text on the website black" },
  { fg: "site-muted", bg: "site-black", min: 4.5, use: "sign-in panel secondary text on the website black" },
  { fg: "site-amber", bg: "site-black", min: 4.5, use: "sign-in panel icons, website link and focus ring on the black" },
  { fg: "site-black", bg: "site-amber", min: 4.5, use: "label on the amber sign-in button" },
  { fg: "notice-fg", bg: "notice-bg", min: 4.5, use: "pilot banner and test-mode chip" },
  { fg: "notice-fg", bg: "surface", min: 3, use: "test-mode chip border against a panel (UI)" },
  { fg: "accent", bg: "notice-bg", min: 4.5, use: "a link inside a notice" },
  ...STATUS.flatMap((k): TokenPair[] => [
    { fg: `${k}-fg`, bg: `${k}-bg`, min: 4.5, use: "badge word and icon on its tint" },
    { fg: `${k}-fg`, bg: "surface", min: 4.5, use: "status text in a panel" },
    { fg: `${k}-fg`, bg: "bg", min: 4.5, use: "status text on the page" },
    { fg: `${k}-fg`, bg: "tint", min: 4.5, use: "status text in a selected row" },
    { fg: "accent", bg: `${k}-bg`, min: 4.5, use: "a link inside a status callout" },
  ]),
];
