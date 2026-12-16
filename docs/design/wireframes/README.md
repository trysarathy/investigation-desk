# Clearline Azure wireframes: screens A, B and C

These are static, coded wireframes. They are not the live app. Every name, amount, rate and hash in them is fictional.

| File | Screen | What it shows |
|---|---|---|
| `cockpit.html` | A: month-end cockpit | Completeness meter, four KPIs, exceptions by type (with a table view), blockers to close, Lock period disabled with the reason |
| `payment.html` | B: payment evidence | EvidenceRail (proven, claimed and pending links), cost waterfall from invoice to bank credit, ConfidenceMeter with reasons, HashPill, finality per record, audit trail |
| `exceptions.html` | C: exceptions queue | Tabs by type, mini rails, J/K/Enter/A/R/N/E/? shortcuts, bulk preview with 30-second undo, 480 px evidence drawer |

Open a file in a browser. Add `?theme=dark` to see the dark theme. All colour, spacing and type come from `src/styles/azure-tokens.css`; `wireframes.css` has no raw colours, and `tests/azure-wireframes.test.ts` checks that.

## Checks done on 13 Dec 2026

- axe-core 4.x (WCAG 2.0–2.2 A/AA rules): 0 violations on all three pages, at 1440 px in light and dark and at 390 px in light.
- Horizontal scroll at 390 px: none on any page. Wide tables scroll inside a focusable, labelled region.
- Contrast of every token pair: `tests/azure-tokens.test.ts` (table in `docs/design/AZURE.md`).

Not checked yet: screen readers (VoiceOver, NVDA), 200% and 400% zoom, Windows high-contrast mode. The keyboard shortcuts are shown here but not wired; the wireframes have no script.

## Known open points

- With the drawer open at 1440 px, the queue table scrolls sideways. The built screen should hide Age and Owner while the drawer is open.
- Confidence on screen B is a level (High, Medium or Low) with reasons for and against, ranked alternatives and what would change it. No number is shown until it is calibrated (decision D4; `docs/THEORY.md` §3 and §5). The live engine today is rule-based with no score.
- Evidence rail: solid azure = proven, dashed slate with “?” = claimed by the provider, hollow ring and dotted line = waiting for data, crimson break = missing or contradicting. Status chips pair each colour with its own icon shape (check, filled check, half circle, triangle, dashed “?”, ring).
- Navigation follows decision D2: left, 240 px (collapses to 64 px), groups Close, Payments, Exceptions, Batches, Evidence, Connect, Admin. The top bar has the company switcher, period, data freshness, ⌘K, theme and user menu. The UX1 PR's top-section navigation will need to move to this.
