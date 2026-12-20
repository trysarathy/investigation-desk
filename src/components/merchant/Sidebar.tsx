"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { NavItem } from "./Nav";
import sh from "./shell.module.css";

export interface NavSection { title: string | null; items: NavItem[] }

const KEY = "cl-sidebar-collapsed";
const TOGGLE = "cl-sidebar-toggle";
const STATE = "cl-sidebar-state";

/** The phone-width Menu button in the top bar: opens and closes the sidebar drawer (hidden above 900 px). */
export function MenuToggle() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onState = (e: Event) => setOpen((e as CustomEvent<boolean>).detail === true);
    window.addEventListener(STATE, onState);
    return () => window.removeEventListener(STATE, onState);
  }, []);
  return (
    <button type="button" className={sh.menuButton} aria-expanded={open} aria-controls="cl-sidebar" onClick={() => window.dispatchEvent(new Event(TOGGLE))} data-testid="menu-button">
      <span aria-hidden="true">☰</span> Menu
    </button>
  );
}

/** The five-dot clear-line mark (four filled dots and an open one: the evidence still to come). Decorative. */
export function ClearLineMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 44 10" width="44" height="10" aria-hidden="true" focusable="false">
      {[5, 13, 21, 29].map((x) => <circle key={x} cx={x} cy="5" r="3.4" fill="currentColor" />)}
      <circle cx="38" cy="5" r="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

/**
 * Master prompt v3 §9 left sidebar: 240 px, collapsible to 64 px (remembered per browser), a drawer behind the Menu
 * button under 900 px. Plain links (full page loads, as before: see Nav.tsx for the measurement). Filters nothing:
 * the sections come from sidebarSections(merchantNavFor(...)) on the server.
 */
export function Sidebar({ sections, label, brand, badges }: { sections: NavSection[]; label: string; brand: React.ReactNode; badges?: Record<string, number> }) {
  const path = usePathname() ?? "";
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { try { setCollapsed(window.localStorage.getItem(KEY) === "1"); } catch { /* storage unavailable: start expanded */ } }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  // the Menu button lives in the top bar (MenuToggle); it and the drawer talk through two window events
  useEffect(() => {
    const onToggle = () => setOpen((o) => !o);
    window.addEventListener(TOGGLE, onToggle);
    return () => window.removeEventListener(TOGGLE, onToggle);
  }, []);
  useEffect(() => { window.dispatchEvent(new CustomEvent(STATE, { detail: open })); }, [open]);
  const toggle = () => setCollapsed((c) => { try { window.localStorage.setItem(KEY, c ? "0" : "1"); } catch { /* not remembered */ } return !c; });
  const all = sections.flatMap((s) => s.items);
  // an item whose path is the prefix of another item's (the daily report under /control/merchant) is current only on its own page
  const isRoot = (href: string) => all.some((i) => i.href !== href && i.href.startsWith(`${href}/`));
  const current = (href: string) => (isRoot(href) ? path === href : path === href || path.startsWith(`${href}/`));
  return (
    <>
      {open ? <div className={sh.scrim} onClick={() => setOpen(false)} aria-hidden="true" /> : null}
      <aside id="cl-sidebar" className={sh.sidebar} data-open={open ? "true" : "false"} data-collapsed={collapsed ? "true" : "false"}>
        <div className={sh.brandRow}>{brand}<button type="button" className={sh.drawerClose} onClick={() => setOpen(false)} aria-label="Close the menu"><span aria-hidden="true">×</span></button></div>
        <nav className={sh.nav} aria-label={label}>
          {sections.map((s, n) => (
            <div key={s.title ?? `s${n}`} className={sh.section}>
              {s.title ? <p className={sh.sectionTitle} id={`nav-${s.title.toLowerCase()}`}>{s.title}</p> : null}
              <ul className={sh.list} aria-labelledby={s.title ? `nav-${s.title.toLowerCase()}` : undefined}>
                {s.items.map((i) => {
                  const badge = badges?.[i.href];
                  return (
                    <li key={i.href}>
                      <a href={i.href} className={sh.item} aria-current={current(i.href) ? "page" : undefined} title={collapsed ? i.label : undefined}>
                        <span className={sh.glyph} aria-hidden="true">{i.label.slice(0, 1)}</span>
                        <span className={sh.itemLabel}>{i.label}</span>
                        {badge ? <span className={sh.badge} aria-hidden="true" data-testid={`nav-badge-${i.label.toLowerCase()}`}>{badge}</span> : null}
                      </a>
                      {badge ? <span className={sh.srOnly}>{badge} open</span> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <p className={sh.sideFoot}>Read-only. Clearline never moves money.</p>
        <button type="button" className={sh.collapse} onClick={toggle} aria-pressed={collapsed} aria-label={collapsed ? "Expand the menu" : "Collapse the menu"}>
          <span aria-hidden="true">{collapsed ? "»" : "«"}</span><span className={sh.itemLabel}>{collapsed ? "" : "Collapse"}</span>
        </button>
      </aside>
    </>
  );
}

/**
 * The avatar menu: name, role, notifications, Security, Sign out. Its open state lives in the client, so the live
 * refresh (which re-renders the server parts of the page) never closes it under the person. Escape closes it.
 */
export function AvatarMenu({ initials, children }: { initials: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className={sh.avatarMenu}>
      <button type="button" className={sh.avatar} data-testid="account-menu" aria-expanded={open} aria-controls="cl-account-menu" onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">{initials}</span><span className={sh.srOnly}>Account menu</span>
      </button>
      <div id="cl-account-menu" className={sh.avatarPanel} hidden={!open}>{children}</div>
    </div>
  );
}
