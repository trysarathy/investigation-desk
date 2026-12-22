"use client";

import { useState } from "react";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";

/**
 * v1/email-access part B: the platform console's SAMPLE COMPANY section (its own section and component: the live
 * organisation list and the other console sections are untouched). One click creates "Sample company (fictional)"
 * and builds it in short steps (each a request of a few seconds), showing where the build is ("Day 12 of 30"); the
 * build can be left at any time: the server builds it in the background (fix/sample-company-server-build), and
 * "Continue building" only nudges it (same lease). "Reset sample company" builds a fresh one; when it
 * is finished, the real people's memberships move to it and the old one is retired (nothing is deleted).
 * Every request is checked on the server (same origin, a platform operator); what is shown after it is what the
 * server answered.
 */

export interface SampleCompanyView {
  orgId: string; name: string; slug: string; createdAt: string; unitsDone: number; unitsTotal: number; progress: string;
  finished: boolean; retired: boolean; replaces: string | null; realMembers: number; stopped?: string | null;
}

type State =
  | { kind: "idle" }
  | { kind: "building"; orgId: string; unitsDone: number; unitsTotal: number; progress: string }
  | { kind: "error"; message: string };

async function post(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const e = data?.error as { message?: string } | undefined;
    throw new Error(e?.message ?? `The server refused this (HTTP ${res.status}).`);
  }
  return data ?? {};
}

const API = "/api/control/platform/sample-company";

export function SampleCompanySection({ companies }: { companies: SampleCompanyView[] }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const current = companies.find((c) => !c.retired && !c.replaces) ?? companies.find((c) => !c.retired && c.finished);
  // a replacement being built comes first: "Continue building" builds it, not the company it replaces
  const pending = companies.find((c) => !c.retired && !c.finished && c.replaces) ?? companies.find((c) => !c.retired && !c.finished);
  // v4 P0: an unfinished current company (stuck or not) can be replaced by a fresh one, or retired; nothing is deleted
  const unfinished = companies.find((c) => !c.retired && !c.finished && !c.replaces);
  const replacing = unfinished ? companies.some((c) => !c.retired && c.replaces === unfinished.orgId) : false;
  const busy = state.kind === "building";

  async function build(orgId: string, start: { unitsDone: number; unitsTotal: number; progress: string }) {
    setState({ kind: "building", orgId, ...start });
    try {
      for (let i = 0; i < 1000; i++) {
        const r = await post(`${API}/step`, { orgId });
        const next = { unitsDone: Number(r.unitsDone), unitsTotal: Number(r.unitsTotal), progress: String(r.progress) };
        setState({ kind: "building", orgId, ...next });
        if (r.finished === true) { window.location.reload(); return; }
        if (r.busy === true) await new Promise((ok) => setTimeout(ok, 3_000)); // another tab is building it
      }
    } catch (e) { setState({ kind: "error", message: (e as Error).message }); }
  }
  async function retire(orgId: string) {
    if (!window.confirm("Retire this unfinished sample company? Nothing is deleted; you can then create a fresh one.")) return;
    setState({ kind: "building", orgId, unitsDone: 0, unitsTotal: 1, progress: "Retiring the unfinished sample company" });
    try { await post(`${API}/retire`, { orgId }); window.location.reload(); } catch (e) { setState({ kind: "error", message: (e as Error).message }); }
  }
  async function start(url: string, body: unknown) {
    setState({ kind: "building", orgId: "", unitsDone: 0, unitsTotal: 1, progress: "Creating the organisation" });
    try {
      const r = await post(url, body);
      await build(String(r.orgId), { unitsDone: 0, unitsTotal: Number(r.unitsTotal), progress: String(r.progress) });
    } catch (e) { setState({ kind: "error", message: (e as Error).message }); }
  }

  return (
    <section className={x.section} aria-labelledby="sample-h" data-testid="sample-company-section">
      <div className={x.sectionHead}>
        <h2 id="sample-h">Sample company <span className={x.count}>(Sample · fictional data)</span></h2>
        <p>A fictional company with a 60-day world, for people you invite to explore Clearline. It is never a live organisation: its data is fictional, its packs are never signed and it has no daily roots.</p>
      </div>
      <div className={x.card}>
        {companies.length === 0 ? <p className={x.note}>There is no sample company yet. Creating one takes a few minutes; you are its Admin.</p> : null}
        {companies.filter((c) => !c.retired).map((c) => (
          <p key={c.orgId} className={x.note} data-testid="sample-company-row">
            <strong>{c.name}</strong> (<span className={x.mono}>{c.slug}</span>) · {c.finished ? "Ready" : `Still being prepared: ${c.progress} (${c.unitsDone} of ${c.unitsTotal} steps)`}
            {c.replaces ? " · replaces the current sample company when ready" : ""} · {c.realMembers} real member{c.realMembers === 1 ? "" : "s"}
            {c.stopped ? <><br /><strong role="alert" data-testid="sample-company-stopped">{c.stopped}</strong></> : null}
          </p>
        ))}
        {state.kind === "building" ? (
          <div role="status" aria-live="polite" data-testid="sample-company-progress">
            <p className={x.note}>{state.progress} · {state.unitsDone} of {state.unitsTotal} steps. The server keeps building in the background; you can leave this page.</p>
            <progress max={state.unitsTotal} value={state.unitsDone} aria-label="Sample company build progress">{state.unitsDone} of {state.unitsTotal}</progress>
          </div>
        ) : null}
        <p className={s.row}>
          {!current && !pending ? (
            <button type="button" className={s.button} disabled={busy} aria-disabled={busy} onClick={() => void start(API, {})}>Create sample company</button>
          ) : null}
          {pending ? (
            <button type="button" className={s.button} disabled={busy} aria-disabled={busy} onClick={() => void build(pending.orgId, pending)}>Continue building</button>
          ) : null}
          {unfinished && !replacing ? (
            <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} aria-disabled={busy} onClick={() => void start(`${API}/reset`, { orgId: unfinished.orgId })}>Start a fresh sample company</button>
          ) : null}
          {unfinished ?? pending ? (
            <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} aria-disabled={busy} onClick={() => void retire((unfinished ?? pending)!.orgId)}>Retire this one</button>
          ) : null}
          {current?.finished && !pending ? (
            <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} aria-disabled={busy} onClick={() => void start(`${API}/reset`, { orgId: current.orgId })}>Reset sample company</button>
          ) : null}
        </p>
        {state.kind === "error" ? <p role="alert" className={`${s.result} ${s.resultError}`}>Refused: {state.message}</p> : null}
        <p className={x.note}>A reset (or “Start a fresh sample company”, while one is unfinished or stuck) builds a fresh sample company; when it is ready, its real members move to it with the same roles and the old one is retired. “Retire this one” retires an unfinished one now. Nothing is deleted.</p>
      </div>
    </section>
  );
}
