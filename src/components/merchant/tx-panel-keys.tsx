"use client";
import { useEffect } from "react";

/** v4 M3b: focus moves into the detail panel when it opens; Escape closes it, back to the same row. */
export function TxPanelKeys({ targetId, closeHref }: { targetId: string; closeHref: string }) {
  useEffect(() => {
    document.getElementById(targetId)?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // Escape inside a field, or in an open menu or dialog (⌘K), belongs to that control
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, select, textarea, [role=dialog], [role=group], details")) return;
      window.location.assign(closeHref);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [targetId, closeHref]);
  return null;
}
