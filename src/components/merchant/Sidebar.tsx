"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { NavItem } from "./Nav";
import sh from "./shell.module.css";

export interface NavSection { title: string | null; items: NavItem[]; more?: boolean }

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

/**
 * v4 logo, Option A "matched pair" (founder, 21 Dec 2026): two points joined by a line in a blue tile. Decorative; the
 * accessible name is on the wrapper. Colours are tokens (the tile is the accent, the mark is the on-brand ink).
 */
export function LogoA({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      <rect className={sh.logoTile} width="24" height="24" rx="6" />
      <line className={sh.logoLine} x1="7.5" y1="12" x2="16.5" y2="12" strokeWidth="2" strokeLinecap="round" />
      <circle className={sh.logoDot} cx="7" cy="12" r="2.6" />
      <circle className={sh.logoDot} cx="17" cy="12" r="2.6" />
    </svg>
  );
}

/** Sidebar icons from the approved mockups (clearline-design-source.py.txt, 24×24 strokes). */
const ICON_PATHS: Record<string, string> = {
  overview: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  tx: "M7 7h12l-3-3M17 17H5l3 3",
  inv: "M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7",
  rec: "M4 7h7M4 12h7M4 17h7M15 9l2 2 4-4M15 16h6",
  exc: "M12 3 2 20h20zM12 10v4M12 17h.01",
  wal: "M5 6h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM16 12h2M3 9h15",
  jrn: "M4 4h16v16H4zM4 9h16M9 9v11",
  rep: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  int: "M9 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h4M15 7h4a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-4M8 12h8",
  dev: "m8 8-4 4 4 4M16 8l4 4-4 4M13 5l-2 14",
  set: "M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  lock: "M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4",
};

/** Which mockup icon each existing page uses (the nearest v4 screen); anything unlisted gets the reconciliation icon. */
const ICON_FOR: Record<string, keyof typeof ICON_PATHS> = {
  "/control/merchant/overview": "overview", "/control/merchant": "overview", "/control/merchant/month-end": "rep",
  "/control/merchant/payments": "tx", "/control/merchant/invoices": "inv", "/control/merchant/exceptions": "exc", "/control/merchant/trade": "inv",
  "/control/merchant/reconciliation": "rec", "/control/merchant/batches": "rec", "/control/merchant/approvals": "rec", "/control/merchant/runs": "rec",
  "/control/merchant/journal": "jrn", "/control/merchant/ledger": "int", "/control/merchant/posting-rules": "jrn", "/control/merchant/evidence": "rep",
  "/control/merchant/reports": "rep", "/control/merchant/accounting": "rep", "/control/merchant/pilot": "rep", "/control/merchant/audit": "rep",
  "/control/merchant/connect": "int", "/control/merchant/uploads": "int", "/control/merchant/setup": "set", "/control/merchant/wallets": "wal", "/control/merchant/developers": "dev",
  "/control/merchant/settings": "set", "/control/merchant/admin": "set", "/control/merchant/access-review": "set",
  "/control/merchant/notifications": "set", "/control/merchant/getting-started": "set", "/control/security": "lock",
  "/control/merchant/provider": "overview", "/control/merchant/provider/onboarding": "int", "/control/merchant/provider/pilot": "rep",
};

export const navIconFor = (href: string): keyof typeof ICON_PATHS => ICON_FOR[href] ?? "rec";

function NavIcon({ href }: { href: string }) {
  return (
    <svg className={sh.icon} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[navIconFor(href)]} />
    </svg>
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
 * v4 section sidebar (approved mockups): 224 px under the full-width navy top bar, mockup icons, collapsible to 64 px (remembered per browser), a drawer behind the Menu
 * button under 900 px. Plain links (full page loads, as before: see Nav.tsx for the measurement). Filters nothing:
 * the sections come from sidebarSections(merchantNavFor(...)) on the server.
 */
export function Sidebar({ sections, label, badges, counts }: {
  sections: NavSection[]; label: string; badges?: Record<string, number>;
  /** B237 (mockup 02 sidebar "Transactions 1,281"): how many rows a list holds, in quiet text beside its name; hidden when collapsed. */
  counts?: Record<string, number>;
}) {
  const path = usePathname() ?? "";
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState<boolean | null>(null);
  // B359: "More" opened before the page was interactive (the browser toggles <details> by itself) is kept as opened
  const moreRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (moreRef.current?.open) setMoreOpen(true); }, []);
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
        <div className={sh.brandRow}><button type="button" className={sh.drawerClose} onClick={() => setOpen(false)} aria-label="Close the menu"><span aria-hidden="true">×</span></button></div>
        <nav className={sh.nav} aria-label={label}>
          {sections.filter((s) => s.items.length > 0).map((s, n) => {
            const list = (
              <ul className={sh.list} aria-labelledby={s.title && !s.more ? `nav-${s.title.toLowerCase()}` : undefined}>
                {s.items.map((i) => {
                  const badge = badges?.[i.href], count = badge ? undefined : counts?.[i.href];
                  return (
                    <li key={i.href}>
                      <a href={i.href} className={sh.item} aria-current={current(i.href) ? "page" : undefined} title={collapsed ? i.label : undefined}>
                        <NavIcon href={i.href} />
                        <span className={sh.itemLabel}>{i.label}</span>
                        {badge ? <span className={`${sh.navCount} ${sh.badge}`} aria-hidden="true" data-testid={`nav-badge-${i.label.toLowerCase()}`}>{badge}</span> : null}
                        {count !== undefined ? <span className={sh.navCount} aria-hidden="true" data-testid={`nav-count-${i.label.toLowerCase()}`}>{count.toLocaleString("en-US")}</span> : null}
                      </a>
                      {badge ? <span className={sh.srOnly}>{badge} open</span> : null}
                      {count !== undefined ? <span className={sh.srOnly}>{count.toLocaleString("en-US")} in all</span> : null}
                    </li>
                  );
                })}
              </ul>
            );
            // B359: "More" folds the pages the mockups do not list; open when the current page is one of them, and
            // always shown when the sidebar is collapsed to icons (a closed group would hide them there)
            if (s.more && !collapsed) {
              return (
                <details key="more" ref={moreRef} className={sh.section} open={moreOpen ?? s.items.some((i) => current(i.href))} onToggle={(e) => setMoreOpen(e.currentTarget.open)} data-testid="nav-more">
                  <summary className={`${sh.sectionTitle} ${sh.moreSummary}`}>{s.title}<span className={sh.srOnly}>, {s.items.length} more pages</span></summary>
                  {list}
                </details>
              );
            }
            return (
              <div key={s.title ?? `s${n}`} className={sh.section}>
                {s.title ? <p className={sh.sectionTitle} id={`nav-${s.title.toLowerCase()}`}>{s.title}</p> : null}
                {list}
              </div>
            );
          })}
        </nav>
        <p className={sh.sideFoot}><svg className={sh.footIcon} viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false"><path d={ICON_PATHS.lock} /></svg><span>Read-only. Clearline never holds keys or moves funds.</span></p>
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
