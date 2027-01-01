import type { Metadata } from "next";
import { can } from "@/server/authz";
import { merchantMember } from "@/server/merchant-page";
import { listNotifications } from "@/server/notifications";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import x from "@/components/control/screens.module.css";
import { AcknowledgeNotice, MarkNotificationsRead } from "@/components/merchant/forms";
import { Chip, Empty, one } from "@/components/merchant/ui";
import { when } from "@/components/control/ui";

export const metadata: Metadata = { title: "Notifications" };

const KIND: Record<string, string> = {
  run_finished: "Run finished", run_failed: "Run failed", exception_assigned: "Exception", approval_waiting: "Approval waiting",
  bank_statement_waiting: "Statement to confirm", rule_change: "Rule change",
};

/** B368: 50 a page, newest first; the page says how many there are and links the older ones. */
const PER = 50;
const PATH = "/control/merchant/notifications";

/** The signed-in member's notifications: those for their role in this organisation, newest first. */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx } = await merchantMember();
  const raw = one((await searchParams).page);
  const asked = raw && /^\d{1,4}$/.test(raw) ? Math.max(1, Number(raw)) : 1;
  let v = await listNotifications(ctx, { limit: PER, offset: (asked - 1) * PER });
  const pages = Math.max(1, Math.ceil(v.total / PER));
  const pageNo = Math.min(asked, pages);
  if (pageNo !== asked) v = await listNotifications(ctx, { limit: PER, offset: (pageNo - 1) * PER });
  const first = (pageNo - 1) * PER;
  const pageHref = (n: number) => (n > 1 ? `${PATH}?page=${n}` : PATH);
  const unread = v.notifications.filter((n) => !n.read).map((n) => n.id);
  // the button marks the notifications on this page; it says so when others are still unread
  const onlyThese = v.unread > unread.length;
  const approver = can(ctx.role, "decide_approval");
  return (
    <>
      <div className={x.head}>
        <div className={x.headText}>
          <h1 className={s.title}>Notifications</h1>
          <p>What needs you, for your role: finished or failed runs, new exceptions your role owns, approvals waiting, bank statements waiting for a second person, and rule changes. <span data-testid="unread-count">{v.unread} unread.</span></p>
        </div>
        {unread.length ? <div className={x.headTools}><MarkNotificationsRead ids={unread} label={onlyThese ? `Mark these ${unread.length} as read` : undefined} /></div> : null}
      </div>
      {pages > 1 ? <p className={s.small} data-testid="notifications-range">Showing {first + 1}–{first + v.notifications.length} of {v.total.toLocaleString("en-US")}, newest first.</p> : null}
      {v.notifications.length === 0 ? <Empty>No notifications for your role yet.</Empty> : (
        <ul aria-label="Notifications" className={x.feed}>
          {v.notifications.map((n) => (
            <li key={n.id} id={n.subjectType === "rule_change_notice" ? `notice-${n.subjectId}` : undefined} className={x.feedItem} data-testid="notification">
              <span className={`${x.dot} ${n.read ? "" : x.dotNew}`} aria-hidden="true" />
              <div className={x.feedBody}>
                <p className={x.feedMeta}><Chip tone={n.kind === "run_failed" ? "warn" : n.read ? undefined : "info"}>{KIND[n.kind] ?? n.kind}</Chip>{n.read ? null : <strong className={x.newWord}>New</strong>} <span className={x.mono}>{when(n.createdAt)}</span></p>
                <p className={x.feedTitle}>{n.href ? <a href={n.href}>{n.title}</a> : n.title}</p>
                {n.notice ? (n.notice.acknowledged ? <p className={x.note}>Acknowledged by {n.notice.acknowledged.by} on <span className={x.mono}>{when(n.notice.acknowledged.at)}</span>.</p>
                  : approver ? <AcknowledgeNotice noticeId={n.subjectId} orderId={n.notice.orderId} /> : <p className={x.note}>Waiting for an Approver to acknowledge.</p>) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 ? (
        <nav className={m.pager} aria-label="Pages of notifications" data-testid="notifications-pager">
          <span className={s.small}>Page {pageNo} of {pages}</span>
          {pageNo > 1 ? <a href={pageHref(pageNo - 1)} rel="prev">Newer</a> : null}
          {pageNo < pages ? <a href={pageHref(pageNo + 1)} rel="next">Older</a> : null}
        </nav>
      ) : null}
    </>
  );
}
