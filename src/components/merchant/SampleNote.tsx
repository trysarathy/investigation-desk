"use client";

import { useState } from "react";
import { switchOrganisation } from "@/components/control/OrgSwitchMenu";
import c from "@/components/control/org-switch.module.css";

/**
 * v1/email-access part C: in a sample company, for a person who also belongs to a live organisation, the note
 * "You're viewing sample data. Switch to <live> for the live workspace." with a button that switches to it.
 */
export function SampleNote({ text, liveName, liveSlug }: { text: string; liveName: string; liveSlug: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={c.note} role="note" aria-label="Sample data" data-testid="sample-note">
      <p>{text}</p>
      <button type="button" className={c.noteButton} disabled={busy} aria-disabled={busy} data-testid="sample-note-switch" onClick={async () => {
        setBusy(true);
        setError(null);
        const e = await switchOrganisation(liveSlug);
        if (e) { setError(e); setBusy(false); }
      }}>{busy ? "Switching…" : `Switch to ${liveName}`}</button>
      {error ? <p role="alert">Refused: {error}</p> : null}
    </div>
  );
}
