"use client";

import { useState, type ReactNode } from "react";
import m from "./merchant.module.css";

/**
 * B363: a list's toolbar row (search, filter pills, View and Columns). On a phone (600 px or narrower) the filter
 * pills fold behind one "Filters" button, so the table starts near the top of the screen instead of after three rows
 * of pills; the search box, View and Columns stay where they are. Wider than 600 px nothing changes and the button is
 * not shown. The filter form keeps working without JavaScript: the noscript rule shows it unfolded.
 * `formId` is the id of the filter <form> inside `children`; `active` counts the filters now applied.
 */
export function PhoneFilters({ formId, active, testId, children }: { formId: string; active: number; testId?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`${m.txToolbarRow} ${m.phoneFold}`} data-folded={open ? undefined : ""} data-testid={testId}>
      <noscript><style>{`.${m.txToolbarRow}[data-folded] > form { display: flex !important; } .${m.phoneFiltersButton} { display: none !important; }`}</style></noscript>
      <button type="button" className={m.phoneFiltersButton} aria-expanded={open} aria-controls={formId} onClick={() => setOpen((o) => !o)} data-testid="phone-filters-toggle">
        {open ? "Hide filters" : "Filters"}{active > 0 ? <span className={m.phoneFiltersCount}>{"\u00a0"}· {active} on</span> : null}
      </button>
      {children}
    </div>
  );
}
