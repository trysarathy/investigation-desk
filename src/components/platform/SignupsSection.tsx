"use client";

import { useState, type FormEvent } from "react";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import c from "@/components/self-serve/self-serve.module.css";
import { MB, STATUS_LABELS, count, longDate, megabytes, meters, type SelfServeStatus } from "@/lib/clearline/self-serve/limits";

/**
 * v1/self-serve part B: the platform console's SIGN-UPS section (its own section and component; the console's other
 * sections are untouched). Every self-serve organisation with its owner, country, dates, usage against its limits and
 * status; per organisation: raise limits, suspend or unsuspend, delete (typing its name). Every request is checked on
 * the server (same origin, a platform operator, the prov_selfserve_* functions) and audited; what is shown after it is
 * what the server answered (the page reloads).
 */

export interface SignupRow {
  orgId: string; name: string; slug: string; ownerEmail: string | null; country: string; createdAt: string; lastActiveAt: string;
  inactivityWarnedAt: string | null; suspendedAt: string | null; deletedAt: string | null; deletedReason: "inactive" | "operator" | null;
  erasedAt: string | null; deletionDue: string; status: SelfServeStatus;
  limits: { uploadBytes: number; paymentRows: number; members: number };
  usage: { uploadBytes: number; paymentRows: number; members: number; pendingInvitations: number };
}
export interface DailyRow { day: string; signups: number; active: number }

const API = "/api/control/platform/self-serve";
const day = (iso: string) => longDate(new Date(iso));

async function post(action: string, body: Record<string, unknown>) {
  const res = await fetch(`${API}/${action}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!res.ok) throw new Error(data?.error?.message ?? `The server refused this (HTTP ${res.status}).`);
}

type Result = { ok: boolean; message: string } | null;

function Manage({ o }: { o: SignupRow }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [typed, setTyped] = useState("");
  const id = `ss-${o.orgId}`;

  async function run(action: string, body: Record<string, unknown>, done: string) {
    setBusy(true); setResult(null);
    try { await post(action, body); setResult({ ok: true, message: done }); window.location.reload(); }
    catch (e) { setResult({ ok: false, message: (e as Error).message }); setBusy(false); }
  }
  function limits(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run("limits", { orgId: o.orgId, uploadMb: f.get("uploadMb"), paymentRows: f.get("paymentRows"), members: f.get("members") }, "Limits saved.");
  }
  function remove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void run("delete", { orgId: o.orgId, confirmName: typed }, "Deleted. Its data is erased by the next daily clean-up.");
  }

  return (
    <details className={x.card} data-testid="signup-manage" data-org={o.slug}>
      <summary><strong>{o.name}</strong> <span className={x.mono}>{o.slug}</span> · {STATUS_LABELS[o.status]}</summary>
      {o.deletedAt ? (
        <p className={x.note}>Deleted on {day(o.deletedAt)} ({o.deletedReason === "operator" ? "by a platform operator" : "for inactivity"}); {o.erasedAt ? `its data was erased on ${day(o.erasedAt)}` : "its data is erased by the next daily clean-up"}. It cannot be used again.</p>
      ) : (
        <div className={c.limitsGrid}>
          <form className={s.form} onSubmit={limits} aria-labelledby={`${id}-limits`}>
            <h3 id={`${id}-limits`} className={x.h}>Limits</h3>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-mb`}>Uploads (MB)</label>
              <input className={s.input} id={`${id}-mb`} name="uploadMb" type="number" inputMode="numeric" required min={50} max={102400} step={1} defaultValue={Math.round(o.limits.uploadBytes / MB)} aria-describedby={`${id}-mb-h`} />
              <span className={s.hint} id={`${id}-mb-h`}>50 to 102,400. Using {megabytes(o.usage.uploadBytes)}.</span>
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-rows`}>Payment rows</label>
              <input className={s.input} id={`${id}-rows`} name="paymentRows" type="number" inputMode="numeric" required min={20000} max={100000000} step={1} defaultValue={o.limits.paymentRows} aria-describedby={`${id}-rows-h`} />
              <span className={s.hint} id={`${id}-rows-h`}>20,000 to 100,000,000. Using {count(o.usage.paymentRows)}.</span>
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-members`}>Members (with pending invitations)</label>
              <input className={s.input} id={`${id}-members`} name="members" type="number" inputMode="numeric" required min={5} max={10000} step={1} defaultValue={o.limits.members} aria-describedby={`${id}-members-h`} />
              <span className={s.hint} id={`${id}-members-h`}>5 to 10,000. Using {count(o.usage.members + o.usage.pendingInvitations)}.</span>
            </div>
            <p className={s.row}><button type="submit" className={s.button} disabled={busy}>Save limits</button></p>
          </form>

          <div>
            <h3 className={x.h}>{o.suspendedAt ? "Suspended" : "Suspend"}</h3>
            <p className={x.note}>{o.suspendedAt
              ? `Suspended on ${day(o.suspendedAt)}: members can sign in and read, nothing can change. Unsuspending restarts the inactivity clock.`
              : "Members can still sign in and read their data; every change, upload, import and invitation is refused."}</p>
            <p className={s.row}>
              <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy}
                onClick={() => void run("suspend", { orgId: o.orgId, suspended: o.suspendedAt ? "false" : "true" }, o.suspendedAt ? "Unsuspended." : "Suspended.")}>
                {o.suspendedAt ? "Unsuspend" : "Suspend"} {o.name}
              </button>
            </p>
          </div>

          <form className={s.form} onSubmit={remove} aria-labelledby={`${id}-del`}>
            <h3 id={`${id}-del`} className={x.h}>Delete</h3>
            <p className={x.note}>Nobody can use it from now on; its data (files included) is erased by the next daily clean-up, keeping only the minimal audit record. This cannot be undone.</p>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-confirm`}>Type the organisation name to confirm: {o.name}</label>
              <input className={s.input} id={`${id}-confirm`} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={300} />
            </div>
            <p className={s.row}><button type="submit" className={`${s.button} ${s.buttonDanger}`} disabled={busy || typed !== o.name} aria-disabled={busy || typed !== o.name}>Delete {o.name}</button></p>
          </form>
        </div>
      )}
      {result ? <p role={result.ok ? "status" : "alert"} className={`${s.result} ${result.ok ? s.resultOk : s.resultError}`}>{result.ok ? result.message : `Refused: ${result.message}`}</p> : null}
    </details>
  );
}

export function SignupsSection({ rows, daily, signupOn }: { rows: SignupRow[]; daily: DailyRow[]; signupOn: boolean }) {
  const open = rows.filter((o) => !o.deletedAt);
  const totals = daily.reduce((a, d) => ({ signups: a.signups + d.signups }), { signups: 0 });
  return (
    <section className={x.section} aria-labelledby="signups-h" data-testid="signups-section">
      <div className={x.sectionHead}>
        <h2 id="signups-h">Sign-ups <span className={x.count}>({open.length} open, {rows.length - open.length} deleted)</span></h2>
        <p>Workspaces people created themselves{signupOn ? "" : " (self sign-up is off now; these were created while it was on)"}. Each has limits; one nobody signs in to for 30 days is warned and deleted at 45. You see names, the owner&rsquo;s email and counts, never their data.</p>
      </div>
      {rows.length === 0 ? <p className={x.note}>No self-serve workspace yet.</p> : (
        <div className={s.tableWrap} role="region" aria-labelledby="signups-table-cap" tabIndex={0}>
          <table className={s.table} data-testid="signups-table">
            <caption id="signups-table-cap">Self-serve workspaces, newest first</caption>
            <thead><tr><th scope="col">Organisation</th><th scope="col">Owner</th><th scope="col">Country</th><th scope="col">Created</th><th scope="col">Last active</th><th scope="col">Usage / limits</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {[...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((o) => (
                <tr key={o.orgId} data-testid="signup-row" data-org={o.slug} data-status={o.status}>
                  <th scope="row" className={c.orgCell}>{o.name}<br /><span className={`${x.mono} ${x.small}`}>{o.slug}</span></th>
                  <td>{o.ownerEmail ?? <span className={x.muted}>erased</span>}</td>
                  <td>{o.country}</td>
                  <td className={c.compact}>{day(o.createdAt)}</td>
                  <td className={c.compact}>{day(o.lastActiveAt)}</td>
                  <td>
                    <ul className={c.compact}>
                      {meters(o.usage, o.limits).map((m) => (
                        <li key={m.kind} className={m.state === "full" ? c.full : undefined}>
                          {m.kind === "uploads" ? "MB" : m.kind === "payment_rows" ? "Rows" : "Members"}: {m.kind === "uploads" ? `${megabytes(m.used).replace(" MB", "")} / ${megabytes(m.limit)}` : `${m.usedText} / ${m.limitText}`}{m.state === "full" ? " (full)" : m.state === "near" ? " (near)" : ""}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>
                    <strong>{STATUS_LABELS[o.status]}</strong>
                    {o.status === "warned" ? <><br /><span className={x.small}>deletion due {day(o.deletionDue)}</span></> : null}
                    {o.status === "deleted" ? <><br /><span className={x.small}>{o.deletedReason === "operator" ? "by an operator" : "inactive"}{o.erasedAt ? ", erased" : ", erasure pending"}</span></> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows.length ? (
        <>
          <h3 className={x.h} id="signups-manage-h">Manage a workspace</h3>
          <div aria-labelledby="signups-manage-h" role="group">{rows.map((o) => <Manage key={o.orgId} o={o} />)}</div>
        </>
      ) : null}

      <h3 className={x.h} id="signups-daily-h">Last 30 days</h3>
      <p className={x.note}>{totals.signups} sign-up{totals.signups === 1 ? "" : "s"} in the last 30 days. A workspace counts as active on a day (UTC) when any member used it.</p>
      {/* v4 M3b (B169): the table below as a file, counts only */}
      <p className={s.row}><a className={`${s.button} ${s.buttonSecondary}`} href="/api/control/platform/signups-daily" download data-testid="signups-daily-csv" aria-describedby="signups-daily-cap">Export CSV</a></p>
      <div className={s.tableWrap} role="region" aria-labelledby="signups-daily-cap" tabIndex={0}>
        <table className={s.table} data-testid="signups-daily">
          <caption id="signups-daily-cap">Sign-ups and active workspaces per day (UTC), newest first</caption>
          <thead><tr><th scope="col">Day</th><th scope="col" className={s.num}>Sign-ups</th><th scope="col" className={s.num}>Active workspaces</th></tr></thead>
          <tbody>
            {daily.map((d) => (
              <tr key={d.day} data-testid="daily-row" data-day={d.day}><th scope="row" className={c.compact}>{longDate(new Date(`${d.day}T00:00:00Z`))}</th><td className={s.num}>{d.signups}</td><td className={s.num}>{d.active}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
