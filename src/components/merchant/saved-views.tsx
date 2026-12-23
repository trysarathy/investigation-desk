"use client";

import { useEffect, useId, useState } from "react";
import { addView, builtInViews, currentView, readViews, removeView, viewQuery, type SavedView, type ViewScreen } from "@/lib/clearline/merchant/saved-views";
import s from "@/components/control/control.module.css";
import q from "./exceptions-queue.module.css";

/** "View: My queue": built-in and saved filter sets, as links. Saved ones live in this browser only (never sent). */
export function SavedViews({ path, query, storageKey, screen = "exceptions" }: { path: string; query: string; storageKey: string; screen?: ViewScreen }) {
  const id = useId();
  const [views, setViews] = useState<SavedView[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { try { setViews(readViews(localStorage.getItem(storageKey), screen)); } catch { /* the built-in views still work */ } }, [storageKey, screen]);
  const keep = (v: SavedView[]) => {
    try { localStorage.setItem(storageKey, JSON.stringify(v)); } catch { setError("This browser does not allow saving views."); return false; }
    setViews(v); setError(null);
    return true;
  };
  const now = viewQuery(query, screen);
  const link = (v: SavedView) => <a href={v.query ? `${path}?${v.query}` : path} aria-current={v.query === now ? "page" : undefined}>{v.name}</a>;
  return (
    <details className={q.views} data-testid="saved-views">
      <summary>View: {currentView(views, query, screen)}</summary>
      <div className={q.viewsMenu}>
        <ul>
          {builtInViews(screen).map((v) => <li key={v.name}>{link(v)}</li>)}
          {views.map((v) => <li key={v.name}>{link(v)}<button type="button" aria-label={`Remove view ${v.name}`} onClick={() => keep(removeView(views, v.name))}>Remove</button></li>)}
        </ul>
        <form onSubmit={(ev) => {
          ev.preventDefault();
          const form = ev.currentTarget, r = addView(views, String(new FormData(form).get("name") ?? ""), query, screen);
          if ("error" in r) setError(r.error); else if (keep(r.views)) form.reset();
        }}>
          <label htmlFor={id}>Save these filters as</label>
          <input id={id} name="name" className={s.input} maxLength={40} required autoComplete="off" />
          <button type="submit" className={`${s.button} ${s.buttonSecondary}`}>Save view</button>
          <p className={s.small}>Kept in this browser only.</p>
          {error ? <p role="alert" className={`${s.result} ${s.resultError}`}>{error}</p> : null}
        </form>
      </div>
    </details>
  );
}
