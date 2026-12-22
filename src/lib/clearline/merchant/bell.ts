/**
 * v4 M3a (B132): the bell in the top bar, as in the approved mockup (01-overview-dark: bell with a small count).
 * Pure so the words and the cap are tested without a browser. The count is the member's own unread notifications
 * (src/server/notifications.ts unreadCount), never anyone else's.
 */
export type Bell = { label: string; badge: string | null };

export function bellOf(unread: number): Bell {
  const n = Number.isFinite(unread) && unread > 0 ? Math.floor(unread) : 0;
  if (n === 0) return { label: "Notifications, none unread", badge: null };
  return { label: `Notifications, ${n} unread`, badge: n > 99 ? "99+" : String(n) };
}
