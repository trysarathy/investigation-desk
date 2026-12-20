"use client";
import { useEffect } from "react";

/**
 * D4: moves focus into the evidence drawer when it opens, Escape closes it (back to the same row), and the drawer
 * starts right under the 56 px top bar wherever that bar is (below the environment notice at the top of the page,
 * at 0 once the page scrolls and the bar sticks).
 */
export function DrawerFocus({ targetId, closeHref }: { targetId: string; closeHref: string }) {
  useEffect(() => {
    const el = document.getElementById(targetId);
    el?.focus({ preventScroll: true });
    const bar = document.querySelector<HTMLElement>("[data-topbar]");
    const place = () => { if (el && bar) el.style.top = `${Math.max(0, Math.round(bar.getBoundingClientRect().bottom))}px`; };
    place();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") window.location.assign(closeHref); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("scroll", place); window.removeEventListener("resize", place); };
  }, [targetId, closeHref]);
  return null;
}
