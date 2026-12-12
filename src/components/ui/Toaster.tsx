"use client";

import { useEffect, useState } from "react";
import u from "./ui.module.css";

/**
 * UX 6: a toast for the server's confirmation, shown where the eye is (bottom corner) instead of only next to a control
 * that may be scrolled away. It is a visual echo: the inline role="status" message next to the control stays, and is
 * what screen readers hear, so the toast itself is not a live region (no double announcement). Success only; a
 * refusal stays inline as role="alert" next to the form that was refused. A confirmation whose control is gone after the
 * reload (OrphanFlash) has no inline status, so that one is spoken through the Toaster's own polite live region.
 */
type Toast = { id: number; message: string; announce?: boolean };
const queue: Toast[] = [];
let next = 1;
const EVENT = "cl-toast";

/** Queue a confirmation toast. Safe before the Toaster mounts (it drains the queue) and on pages without one (no-op). */
export function toast(message: string, opts?: { announce?: boolean }) {
  if (typeof window === "undefined" || !message) return;
  queue.push({ id: next++, message, announce: opts?.announce });
  if (queue.length > 3) queue.shift();
  window.dispatchEvent(new Event(EVENT));
}

/** Takes every queued toast (oldest first, at most 3). */
export function takeToasts(): Toast[] { return queue.splice(0); }

const SHOW_MS = 6000;

export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  const [paused, setPaused] = useState(false);
  // spoken only for a confirmation with no inline status left on the page (announce), so nothing is heard twice
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    const drain = () => {
      const got = takeToasts();
      if (!got.length) return;
      setItems((cur) => [...cur, ...got].slice(-3));
      const say = got.filter((t) => t.announce).map((t) => t.message).join(" ");
      if (say) setSpoken(say);
    };
    drain();
    window.addEventListener(EVENT, drain);
    return () => window.removeEventListener(EVENT, drain);
  }, []);
  useEffect(() => {
    if (!items.length || paused) return;
    const t = setTimeout(() => setItems((cur) => cur.slice(1)), SHOW_MS);
    return () => clearTimeout(t);
  }, [items, paused]);
  // Always inside a labelled region landmark, so the toast text is never content outside a landmark (axe "region").
  return (
    <section aria-label="Confirmations">
      <p className={u.srOnly} role="status" aria-live="polite" data-testid="toast-live">{spoken}</p>
      {items.length ? (
        <div className={u.toaster} data-testid="toaster" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
          {items.map((t) => (
            <div key={t.id} className={u.toast} data-testid="toast">
              <svg className={u.toastIcon} viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <p className={u.toastText}>{t.message}</p>
              <button type="button" className={u.toastClose} onClick={() => setItems((cur) => cur.filter((x) => x.id !== t.id))}>
                <span aria-hidden="true">×</span><span className={u.srOnly}>Dismiss</span>
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
