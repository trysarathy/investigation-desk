/**
 * Every foreground/background pair of the Azure tokens (src/styles/azure-tokens.css) that the interface uses, with
 * the WCAG 2.2 minimum it must meet (4.5:1 text, 3:1 UI and large text). tests/azure-tokens.test.ts recomputes each
 * in both themes; docs/design/AZURE.md records the ratios.
 */
export interface AzurePair { fg: string; bg: string; min: 4.5 | 3; use: string }

const TEXT_SURFACES = ["bg", "surface", "surface-subtle", "surface-raised", "azure-soft"] as const;
const TINTS = ["review-tint", "exception-tint", "sample-tint"] as const;
const UI_SURFACES = ["bg", "surface", "surface-subtle", "surface-raised"] as const;
const MARKS = ["matched", "exception", "claimed", "pending", "sample"] as const;

export const AZURE_PAIRS: readonly AzurePair[] = [
  ...TEXT_SURFACES.flatMap((s): AzurePair[] => [
    { fg: "text", bg: s, min: 4.5, use: "ink" },
    { fg: "text-2", bg: s, min: 4.5, use: "secondary text" },
    { fg: "azure-text", bg: s, min: 4.5, use: "azure text and links on tints" },
  ]),
  ...TINTS.flatMap((s): AzurePair[] => [
    { fg: "text", bg: s, min: 4.5, use: "ink on a state tint (the label is ink, never orange)" },
    { fg: "text-2", bg: s, min: 4.5, use: "secondary text on a state tint" },
  ]),
  { fg: "azure", bg: "surface", min: 4.5, use: "links on white" },
  { fg: "azure", bg: "bg", min: 4.5, use: "links on the page" },
  { fg: "on-azure", bg: "azure", min: 4.5, use: "primary button label" },
  { fg: "on-azure", bg: "azure-hover", min: 4.5, use: "primary button label, hover" },
  { fg: "on-approved", bg: "approved-bg", min: 4.5, use: "approved chip (filled)" },
  { fg: "exception", bg: "surface", min: 4.5, use: "exception label text" },
  { fg: "claimed", bg: "surface", min: 4.5, use: "claimed label text" },
  { fg: "sample", bg: "surface", min: 4.5, use: "fictional-data banner and badge text" },
  { fg: "sample", bg: "sample-tint", min: 4.5, use: "fictional-data banner text on its tint" },
  { fg: "on-sample", bg: "sample", min: 4.5, use: "fictional-data badge (filled)" },
  { fg: "nav-text", bg: "nav", min: 4.5, use: "navigation labels" },
  { fg: "nav-active", bg: "nav", min: 4.5, use: "active navigation item" },
  ...UI_SURFACES.flatMap((s): AzurePair[] => [
    { fg: "border-control", bg: s, min: 3, use: "input and control borders (UI)" },
    { fg: "focus", bg: s, min: 3, use: "focus ring (UI)" },
    ...MARKS.map((m): AzurePair => ({ fg: m, bg: s, min: 3, use: `${m} icon, rail node or connector (UI)` })),
  ]),
  // The brief's orange is 3.05:1 on white but 2.87:1 on --az-bg and 2.69:1 on --az-surface-subtle, so orange
  // marks (the needs-review half-circle, bar or icon) sit on white surfaces only, always beside an ink label.
  { fg: "review", bg: "surface", min: 3, use: "needs-review icon or bar, on white only (UI)" },
  { fg: "review", bg: "surface-raised", min: 3, use: "needs-review icon or bar in a drawer (UI)" },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i): AzurePair => ({ fg: `viz-${i}`, bg: "surface", min: 3, use: `chart series ${i} (UI)` })),
];
