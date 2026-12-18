"use client";

import { useEffect } from "react";
import { isTypingTarget } from "@/components/ui";
import { approvalKeyAction, intentHint } from "./approval-keys";

/** Keyboard for the approvals page; see approval-keys.ts. Works on the cards marked data-approval-card. */
export function ApprovalKeys() {
  useEffect(() => {
    const cards = () => Array.from(document.querySelectorAll<HTMLElement>("[data-approval-card]"));
    const current = () => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-approval-card]") ?? null;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const target = e.target as HTMLElement;
      const typing = isTypingTarget(target);
      const action = approvalKeyAction(e, typing);
      if (!action) return;
      const list = cards();
      if (!list.length) return;
      const card = current();
      if (action === "next" || action === "prev") {
        const i = card ? list.indexOf(card) : -1;
        const next = list[Math.max(0, Math.min(list.length - 1, action === "next" ? i + 1 : i < 0 ? 0 : i - 1))];
        e.preventDefault();
        next.focus();
        next.scrollIntoView({ block: "nearest" });
        return;
      }
      const form = (card ?? list[0]).querySelector<HTMLFormElement>("form[data-approval-form]");
      if (!form) return;
      const reason = form.querySelector<HTMLTextAreaElement>("textarea[name=reason]");
      if (action === "approve" || action === "reject") {
        e.preventDefault();
        form.dataset.intent = action;
        if (reason) { reason.placeholder = intentHint(action, form.dataset.version ?? ""); reason.focus(); }
        return;
      }
      if (target !== reason) return;
      if (action === "cancel") { delete form.dataset.intent; if (reason) reason.placeholder = ""; (card ?? list[0]).focus(); e.preventDefault(); return; }
      if (action === "submit" && (form.dataset.intent === "approve" || form.dataset.intent === "reject")) {
        e.preventDefault();
        const button = form.querySelector<HTMLButtonElement>(`button[name=decision][value=${form.dataset.intent}]`);
        if (button && !button.disabled) form.requestSubmit(button);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
