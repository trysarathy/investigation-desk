"use client";

import { useId, useState } from "react";
import { send, serverMessage } from "./forms";
import type { SwitchOption } from "@/lib/clearline/sample/orgs";
import c from "./org-switch.module.css";

/**
 * v1/email-access part C: switch the organisation of this browser (POST /api/control/org, which checks the slug
 * against the person's own memberships and the MFA gate), then open that organisation's home (/control/home sends a
 * merchant to /control/merchant and a provider to /control/merchant/provider). Answers the server's refusal, or null
 * once the page is navigating.
 */
export async function switchOrganisation(slug: string): Promise<string | null> {
  let r;
  try { r = await send("POST", "/api/control/org", { slug }); } catch { return "The server could not be reached. Nothing changed."; }
  if (!r.ok) return serverMessage(r.status, r.data);
  window.location.assign("/control/home");
  return null;
}

/**
 * The header's organisation switcher: a native select and a button (keyboard and screen-reader friendly as is), the
 * current organisation marked and preselected, sample companies suffixed "· Sample". Nothing with one organisation.
 */
export function OrgSwitchMenu({ options }: { options: SwitchOption[] }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (options.length < 2) return null;
  const current = options.find((o) => o.current)?.slug ?? options[0].slug;
  return (
    <form className={c.switcher} method="post" autoComplete="off" aria-label="Switch organisation" data-testid="org-switcher" onSubmit={async (ev) => {
      ev.preventDefault();
      const slug = String(new FormData(ev.currentTarget).get("slug") ?? "");
      setBusy(true);
      setError(null);
      const e = await switchOrganisation(slug);
      if (e) { setError(e); setBusy(false); }
    }}>
      <label className={c.label} htmlFor={id}>Organisation</label>
      <select className={c.select} id={id} name="slug" defaultValue={current} data-testid="org-switcher-select">
        {options.map((o) => <option key={o.slug} value={o.slug}>{o.current ? `${o.label} (current)` : o.label}</option>)}
      </select>
      <button className={c.button} type="submit" disabled={busy} aria-disabled={busy}>{busy ? "Switching…" : "Switch"}</button>
      {error ? <p className={c.error} role="alert">Refused: {error}</p> : null}
    </form>
  );
}
