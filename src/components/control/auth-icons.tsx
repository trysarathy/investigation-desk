import type { ReactNode } from "react";

/** v4 M3b: the three line icons of the signed-out panel (approved mockup 08-login). Decorative; the sentence says it. */
function Line({ children }: { children: ReactNode }) {
  return <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>;
}
export const IconLock = () => <Line><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Line>;
export const IconLog = () => <Line><rect x="4" y="4" width="16" height="16" rx="1" /><path d="M4 9h16M9 9v11" /></Line>;
export const IconChain = () => <Line><path d="M9 8H6a4 4 0 0 0 0 8h3M15 8h3a4 4 0 0 1 0 8h-3M9 12h6" /></Line>;
