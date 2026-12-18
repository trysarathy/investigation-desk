/**
 * Approvals keyboard (master prompt v3 §3 WOW 4): j / k move between requests, "a" or "r" chooses approve or reject
 * and moves to the reason, ⌘/Ctrl+Enter in the reason sends that decision, Esc steps back. A key never decides on its
 * own: the reason is required, and sending takes ⌘/Ctrl+Enter after choosing. Pure, so it is tested without a browser.
 */
export type ApprovalKeyAction = "next" | "prev" | "approve" | "reject" | "submit" | "cancel" | null;
export interface KeyLike { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }

export function approvalKeyAction(e: KeyLike, typing: boolean): ApprovalKeyAction {
  const mod = !!(e.metaKey || e.ctrlKey);
  if (typing) {
    if (mod && !e.altKey && e.key === "Enter") return "submit";
    if (e.key === "Escape") return "cancel";
    return null;
  }
  if (mod || e.altKey) return null;
  switch (e.key) {
    case "j": return "next";
    case "k": return "prev";
    case "a": return "approve";
    case "r": return "reject";
    default: return null;
  }
}

/** The reason field's hint once a decision is chosen. */
export const intentHint = (intent: "approve" | "reject", version: string): string =>
  intent === "approve" ? `Reason to approve version ${version}. ⌘/Ctrl+Enter sends the approval; Esc cancels.`
    : `Reason to reject version ${version}. ⌘/Ctrl+Enter sends the rejection; Esc cancels.`;
