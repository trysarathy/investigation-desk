"use client";

import { useId, useState } from "react";
import { putFlash, send, serverMessage } from "@/components/control/forms";
import { bulkCommentText, sendInOrder } from "@/lib/clearline/merchant/bulk-comment";
import s from "@/components/control/control.module.css";
import q from "./exceptions-queue.module.css";

export const COMMENT_FLASH = "exceptions:bulk-comment";

/**
 * v4 M3b (mockup 05-exceptions, "Add comment"): one comment on every selected exception. Each goes through the existing
 * note request, so the server checks and audits them one by one. If one is refused, the rest are not sent and stay
 * selected, so trying again never writes the same comment twice.
 */
export function BulkComment({ selected, onSelect }: { selected: string[]; onSelect: (ids: string[]) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" className={`${s.button} ${s.buttonSecondary}`} onClick={() => setOpen(true)}>Add comment</button>;
  const n = selected.length;
  return (
    <form className={q.bulkComment} data-testid="bulk-comment" onSubmit={(ev) => {
      ev.preventDefault();
      const body = String(new FormData(ev.currentTarget).get("comment") ?? "").trim();
      setBusy(true); setError(null);
      void sendInOrder(selected, async (x) => {
        const r = await send("POST", `/api/control/merchant/exceptions/${encodeURIComponent(x)}/notes`, { kind: "note", body });
        return r.ok ? null : serverMessage(r.status, r.data);
      }).then((r) => {
        setBusy(false);
        if (r.failed) { setError(bulkCommentText(r)); onSelect(r.left); return; }
        putFlash(COMMENT_FLASH, bulkCommentText(r));
        window.location.reload();
      });
    }}>
      <label htmlFor={id}>Comment on {n} exception{n === 1 ? "" : "s"}</label>
      <textarea id={id} name="comment" className={s.textarea} required minLength={3} maxLength={2000} rows={3} aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className={s.small}>Kept in the audit log and cannot be edited or undone. An open exception with a comment moves to Investigating.</p>
      <p className={q.bulkRow}>
        <button type="submit" className={s.button} disabled={busy}>{busy ? "Sending…" : `Comment on ${n}`}</button>
        <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
      </p>
      {error ? <p role="alert" className={`${s.result} ${s.resultError}`}>{error}</p> : null}
    </form>
  );
}
