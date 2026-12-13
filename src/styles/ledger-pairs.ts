/**
 * Every foreground/background pair of the Clearline Ledger tokens (src/styles/ledger-tokens.css) that the interface
 * uses, with the WCAG 2.2 minimum it must meet (4.5:1 text, 3:1 UI). tests/ledger-tokens.test.ts recomputes each in
 * both themes; docs/design/LEDGER.md records the ratios.
 */
export interface LedgerPair { fg: string; bg: string; min: 4.5 | 3; use: string }
const SURFACES = ["canvas", "surface", "surface-sunken", "accent-soft"] as const;
const STATUS = ["matched", "review", "exception", "claimed", "onchain", "pending"] as const;

/** Every pair the interface uses. */
export const LEDGER_PAIRS: readonly LedgerPair[] = [
  ...SURFACES.flatMap((s): LedgerPair[] => [
    { fg: "ink-900", bg: s, min: 4.5, use: "primary text" },
    { fg: "ink-600", bg: s, min: 4.5, use: "secondary text, labels" },
    { fg: "ink-400", bg: s, min: 4.5, use: "placeholder, metadata" },
    { fg: "accent-text", bg: s, min: 4.5, use: "links and teal text" },
    { fg: "line-strong", bg: s, min: 3, use: "input and control borders (UI)" },
    { fg: "focus", bg: s, min: 3, use: "focus ring (UI)" },
  ]),
  { fg: "on-accent", bg: "accent", min: 4.5, use: "primary button label" },
  { fg: "on-accent", bg: "accent-hover", min: 4.5, use: "primary button label, hover" },
  { fg: "accent", bg: "surface", min: 3, use: "the clear line, proven connector (UI)" },
  { fg: "accent", bg: "canvas", min: 3, use: "the clear line on the page (UI)" },
  { fg: "nav-text", bg: "nav", min: 4.5, use: "navigation labels" },
  { fg: "nav-active", bg: "nav", min: 4.5, use: "active navigation item" },
  ...STATUS.flatMap((k): LedgerPair[] => [
    { fg: `st-${k}-fg`, bg: `st-${k}-bg`, min: 4.5, use: `status chip: ${k}` },
    { fg: `st-${k}-fg`, bg: "surface", min: 3, use: `status icon / rail node on a card: ${k} (UI)` },
  ]),
];
