"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import m from "./merchant.module.css";

export interface NavItem { href: string; label: string }
export interface NavGroup { label: string; items: NavItem[] }

/**
 * v1 design-fluid: plain links (a full, server-rendered page load), as the Control menu. Measured on the production build:
 * a full load of a menu page is a steady ~400-500 ms; a client navigation of these dynamic pages streamed the new page in
 * at ~400 ms or ~880 ms (median 853 ms over 10 clicks), so it was slower for the person clicking.
 *
 * UX 1: six sections instead of ~17 tabs. A section with one page is a plain link (named after its page); a section with several opens a small
 * menu of its pages (a native disclosure: Enter / Space / click; Escape or a click elsewhere closes it), and the
 * section you are in lists its pages in a second row, so the page you are on and its neighbours are always one click.
 */
export function MerchantNav({ groups, label }: { groups: NavGroup[]; label: string }) {
  const path = usePathname() ?? "";
  const all = groups.flatMap((g) => g.items);
  // an item whose path is the prefix of another item's (the daily report under /control/merchant) is current only on its own page
  const isRoot = (href: string) => all.some((i) => i.href !== href && i.href.startsWith(`${href}/`));
  const current = (href: string) => (isRoot(href) ? path === href : path === href || path.startsWith(`${href}/`));
  const here = groups.find((g) => g.items.some((i) => current(i.href)));
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const menus = () => [...(ref.current?.querySelectorAll("details") ?? [])];
    const close = (except?: Element) => menus().forEach((d) => { if (d !== except) d.open = false; });
    const onClick = (e: MouseEvent) => { const d = (e.target as Element).closest?.("details"); close(d && ref.current?.contains(d) ? d : undefined); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const open = menus().find((d) => d.open);
      if (open) { open.open = false; open.querySelector("summary")?.focus(); }
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, []);
  return (
    <>
      <nav className={m.mnav} aria-label={label} ref={ref}>
        <ul className={m.mnavList}>
          {groups.map((g) => {
            const on = g === here;
            if (g.items.length === 1) {
              const i = g.items[0];
              return <li key={i.href}><a className={m.mnavTop} href={i.href} aria-current={current(i.href) ? "page" : undefined}>{i.label}</a></li>;
            }
            return (
              <li key={g.label} className={m.mnavGroup}>
                <details>
                  <summary className={m.mnavTop} data-current={on ? "true" : undefined}>
                    {g.label}{on ? <span className={m.srOnly}> (current section)</span> : null}<span className={m.mnavCaret} aria-hidden="true" />
                  </summary>
                  <ul className={m.mnavMenu}>
                    {g.items.map((i) => <li key={i.href}><a href={i.href} aria-current={current(i.href) ? "page" : undefined}>{i.label}</a></li>)}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      </nav>
      {here && here.items.length > 1 ? (
        <nav className={m.subnav} aria-label={`${here.label} pages`} data-testid="section-nav">
          <ul className={m.subnavList}>
            {here.items.map((i) => <li key={i.href}><a href={i.href} aria-current={current(i.href) ? "page" : undefined}>{i.label}</a></li>)}
          </ul>
        </nav>
      ) : null}
    </>
  );
}
