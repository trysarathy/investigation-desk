"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import { OneTimeLink } from "./forms";
import s from "@/components/control/control.module.css";
import c from "@/components/control/org-switch.module.css";

export interface InviteRowDef { id: string; name: string; slug: string; kindLabel: string; sample: boolean; roles: { value: string; label: string }[]; defaultRole: string }

/**
 * v1/email-access part C: the platform console's "Invite a person": one email, and one row per organisation (live
 * organisations and sample companies) with a checkbox and the role in it (Viewer by default; a provider's roles for a
 * provider). The server (and the database) check every organisation and role again; one email or one link for all.
 */
export function InvitePersonForm({ rows }: { rows: InviteRowDef[] }) {
  const m = useMutation("platform:invite-person");
  const id = useId();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [roles, setRoles] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.id, r.defaultRole])));
  const [issued, setIssued] = useState<{ link: string; expiresAt: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (issued) return <OneTimeLink issued={issued} onDone={() => { setIssued(null); window.location.reload(); }} />;
  const chosen = rows.filter((r) => picked[r.id]);
  return (
    <form method="post" className={s.form} autoComplete="off" data-testid="invite-person-form" onSubmit={(ev) => {
      ev.preventDefault();
      if (chosen.length === 0) { setProblem("Choose at least one organisation."); return; }
      setProblem(null);
      const email = String(new FormData(ev.currentTarget).get("email") ?? "").trim();
      void m.run("POST", "/api/control/platform/invitations", { email, organisations: chosen.map((r) => ({ orgId: r.id, role: roles[r.id] })) },
        () => `Invitation sent: ${chosen.map((r) => r.name).join(", ")}.`,
        (d) => { const ok = d?.delivery === "link" && typeof d.link === "string" && typeof d.expiresAt === "string"; if (ok) setIssued({ link: String(d.link), expiresAt: String(d.expiresAt) }); return ok; });
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-email`}>Email</label>
        <input className={s.input} id={`${id}-email`} name="email" type="email" required maxLength={254} autoComplete="off" />
      </div>
      <fieldset className={c.fieldset}>
        <legend className={c.legend}>Organisations and role in each</legend>
        <ul className={c.orgRows}>
          {rows.map((r) => (
            <li className={c.orgRow} key={r.id} data-testid={`invite-row-${r.slug}`}>
              <label className={c.orgCheck}>
                <input type="checkbox" name="org" value={r.id} checked={!!picked[r.id]} onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.checked }))} />
                <span>{r.name}{r.sample ? " · Sample" : ""}<span className={c.orgMeta}>{r.kindLabel} · {r.slug}</span></span>
              </label>
              <span className={c.orgRole}>
                <label htmlFor={`${id}-role-${r.id}`}>Role</label>
                <select className={s.select} id={`${id}-role-${r.id}`} aria-label={`Role in ${r.name}`} value={roles[r.id]} disabled={!picked[r.id]}
                  onChange={(e) => setRoles((x) => ({ ...x, [r.id]: e.target.value }))}>
                  {r.roles.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </span>
            </li>
          ))}
        </ul>
      </fieldset>
      <div><Submit busy={m.busy}>Send invitation</Submit></div>
      {problem ? <p role="alert" className={`${s.result} ${s.resultError}`}>{problem}</p> : null}
      <Result outcome={m.outcome} />
    </form>
  );
}
