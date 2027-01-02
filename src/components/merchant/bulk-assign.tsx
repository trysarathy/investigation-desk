"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { send, serverMessage } from "@/components/control/forms";
import { isTypingTarget } from "@/components/ui";
import { isUndoKey, planBulkAssign, undoPlan, type BulkPlan, type BulkRow } from "@/lib/clearline/merchant/bulk-assign";
import s from "@/components/control/control.module.css";
import q from "./exceptions-queue.module.css";

/**
 * v3 Step 8: bulk re-assign on the exceptions inbox. Choose an owner, see exactly what would change (and what would
 * not, with why), then send. Each exception goes through the existing assign request, so every server check and audit
 * entry applies one by one. After the page reloads with the stored state, "Undo" (or ⌘/Ctrl+Z) puts each one back.
 * The undo is remembered for this tab only; if the browser drops it, nothing is lost, the owners are simply as saved.
 */
const UNDO_KEY = "clearline:exceptions:bulk-undo";
const readUndo = (): BulkPlan | null => { try { const v = sessionStorage.getItem(UNDO_KEY); return v ? JSON.parse(v) as BulkPlan : null; } catch { return null; } };
const writeUndo = (p: BulkPlan | null) => { try { if (p) sessionStorage.setItem(UNDO_KEY, JSON.stringify(p)); else sessionStorage.removeItem(UNDO_KEY); } catch { /* per-tab convenience only */ } };

async function apply(p: BulkPlan): Promise<{ done: string[]; failed: { id: string; message: string } | null }> {
  const done: string[] = [];
  for (const c of p.changes) {
    let r;
    try { r = await send("POST", `/api/control/merchant/exceptions/${encodeURIComponent(c.id)}/assign`, { ownerUserId: c.to.userId }); } catch {
      return { done, failed: { id: c.id, message: "The server could not be reached." } };
    }
    if (!r.ok) return { done, failed: { id: c.id, message: serverMessage(r.status, r.data) } };
    done.push(c.id);
  }
  return { done, failed: null };
}

export function BulkAssign({ rows, selected, owners, onClear, extra }: { /** Another action for the same selection. */ extra?: ReactNode; rows: BulkRow[]; selected: string[]; owners: { userId: string; name: string; role: string }[]; onClear: () => void }) {
  const id = useId();
  const [owner, setOwner] = useState("");
  const [plan, setPlan] = useState<BulkPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [undo, setUndo] = useState<BulkPlan | null>(null);
  useEffect(() => { setUndo(readUndo()); }, []);

  const run = async (p: BulkPlan, isUndo: boolean) => {
    setBusy(true);
    const r = await apply(p);
    setBusy(false);
    const sent = p.changes.filter((c) => r.done.includes(c.id));
    if (r.failed) {
      // keep an undo for whatever did change, so a half-done bulk action can still be put back
      if (!isUndo && sent.length) writeUndo(undoPlan({ ...p, changes: sent }));
      setMessage({ ok: false, text: `Refused at ${r.failed.id}: ${r.failed.message} ${sent.length} of ${p.changes.length} changed before that. Reload to see the stored owners.` });
      return;
    }
    writeUndo(isUndo ? null : undoPlan(p));
    window.location.reload();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!undo || busy || !isUndoKey(e, isTypingTarget(e.target as HTMLElement))) return;
      e.preventDefault();
      void run(undo, true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const to = owner ? { userId: owner, name: owners.find((o) => o.userId === owner)?.name ?? null } : { userId: null, name: null };
  // mockup 05-exceptions: the bar appears with a selection (or when there is something to undo or to report)
  if (!selected.length && !undo && !message) return null;
  return (
    <div className={q.bulk} data-testid="bulk-assign" aria-label="Bulk actions" role="group">
      {undo ? (
        <p className={`${s.small} ${q.bulkNote}`} role="status" data-testid="bulk-undo">
          Last bulk change: {undo.changes.length} exception{undo.changes.length === 1 ? "" : "s"} re-assigned.{" "}
          <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} onClick={() => void run(undo, true)}>Undo (⌘/Ctrl+Z)</button>{" "}
          <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} onClick={() => { writeUndo(null); setUndo(null); }}>Keep</button>
        </p>
      ) : null}
      {selected.length ? <div className={q.bulkBar} data-testid="bulk-bar">
        <strong aria-live="polite">{selected.length} selected</strong>
        <span className={q.bulkSep} aria-hidden="true">·</span>
        <label htmlFor={id}>Assign to</label>
        <select className={q.bulkSelect} id={id} value={owner} onChange={(e) => { setOwner(e.target.value); setPlan(null); }}>
          <option value="">Unassigned</option>
          {owners.map((o) => <option key={o.userId} value={o.userId}>{o.name} ({o.role === "finance" ? "Finance" : "Payment Operations"})</option>)}
        </select>
        <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} onClick={() => { setMessage(null); setPlan(planBulkAssign(rows, selected, to)); }}>Preview</button>
        <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} onClick={() => { setPlan(null); onClear(); }}>Clear selection</button>
        {extra}
        {/* the same keys as the sentence under the table, which screen readers get (the queue's aria-describedby) */}
        <span className={q.bulkKeys} aria-hidden="true" data-testid="bulk-keys">J/K move · A assign · E add evidence · X select · ⌘Z undo</span>
      </div> : null}
      {plan && selected.length ? (
        <div className={q.bulkNote} data-testid="bulk-preview">
          <p>{plan.summary}</p>
          {plan.changes.length ? <ul>{plan.changes.map((c) => <li key={c.id}><span className={s.mono}>{c.id}</span>: {c.from.name ?? (c.from.userId ? "a former member" : "unassigned")} → {c.to.name ?? "unassigned"}</li>)}</ul> : null}
          {plan.skipped.length ? <ul className={s.small}>{plan.skipped.map((k) => <li key={k.id}><span className={s.mono}>{k.id}</span> unchanged: {k.why}</li>)}</ul> : null}
          {plan.changes.length ? <button type="button" className={s.button} disabled={busy} onClick={() => void run(plan, false)}>{busy ? "Sending…" : `Assign ${plan.changes.length}`}</button> : null}
        </div>
      ) : null}
      {message ? <p role={message.ok ? "status" : "alert"} className={`${s.result} ${message.ok ? s.resultOk : s.resultError}`}>{message.text}</p> : null}
    </div>
  );
}
