import { STATUS_LABELS, longDate, meters, suspendedMessage, warningClearedText, warningText, type Meter, type SelfServeStatus } from "@/lib/clearline/self-serve/limits";
import x from "@/components/control/screens.module.css";
import c from "./self-serve.module.css";

/**
 * v1/self-serve part B: what a member of a SELF-SERVE workspace sees about its state, above every page: suspended
 * (they can read, nothing can change), an inactivity warning, or that their visit has just kept the workspace. Nothing
 * is rendered for any other organisation.
 */
export function WorkspaceNotices({ notice, contact }: { notice: { suspended: boolean; warnedDue: Date | null; clearedDue: Date | null } | null; contact: string }) {
  if (!notice) return null;
  return (
    <>
      {notice.suspended ? (
        <section className={`${x.callout} ${x.calloutWarn} ${c.notice}`} aria-labelledby="ws-suspended" data-testid="workspace-suspended">
          <div><h2 id="ws-suspended">This workspace is suspended</h2><p>{suspendedMessage(contact)}</p></div>
        </section>
      ) : null}
      {notice.clearedDue ? (
        <section className={`${x.callout} ${x.calloutOk} ${c.notice}`} aria-labelledby="ws-kept" data-testid="workspace-inactivity-cleared">
          <div><h2 id="ws-kept">Workspace kept</h2><p>{warningClearedText(notice.clearedDue)}</p></div>
        </section>
      ) : notice.warnedDue ? (
        <section className={`${x.callout} ${x.calloutWarn} ${c.notice}`} aria-labelledby="ws-warned" data-testid="workspace-inactivity-warning">
          <div><h2 id="ws-warned">This workspace will be deleted</h2><p>{warningText(notice.warnedDue)}</p></div>
        </section>
      ) : null}
    </>
  );
}

const STATE_TEXT: Record<Meter["state"], string> = { ok: "Within the limit", near: "Near the limit (80% or more)", full: "Limit reached" };

/** Usage against the limits: numbers in words, a bar for the eye (hidden from assistive technology), and the state in words. */
export function UsageMeters({ usage, limits, testId = "usage-meters" }: { usage: { uploadBytes: number; paymentRows: number; members: number; pendingInvitations: number }; limits: { uploadBytes: number; paymentRows: number; members: number }; testId?: string }) {
  return (
    <ul className={c.meters} data-testid={testId}>
      {meters(usage, limits).map((m) => (
        <li key={m.kind} className={`${c.meter} ${c[m.state]}`} data-testid={`meter-${m.kind}`} data-state={m.state}>
          <div className={c.meterHead}>
            <span className={c.meterLabel}>{m.label}</span>
            <span className={c.meterNumbers}>{m.usedText} of {m.limitText} used ({m.percent}%)</span>
          </div>
          <span className={c.bar} aria-hidden="true"><span className={c.fill} style={{ width: `${m.percent}%` }} /></span>
          <span className={c.state}>{STATE_TEXT[m.state]}{m.kind === "members" && usage.pendingInvitations > 0 ? ` · ${usage.members} with access, ${usage.pendingInvitations} invited` : null}</span>
        </li>
      ))}
    </ul>
  );
}

/** The same three numbers in one compact cell (the operator's table). */
export function UsageCompact({ usage, limits }: { usage: { uploadBytes: number; paymentRows: number; members: number; pendingInvitations: number }; limits: { uploadBytes: number; paymentRows: number; members: number } }) {
  return (
    <ul className={c.compact}>
      {meters(usage, limits).map((m) => (
        <li key={m.kind} className={m.state === "full" ? c.full : undefined}>
          {m.kind === "uploads" ? "Uploads" : m.kind === "payment_rows" ? "Rows" : "Members"}: {m.usedText} / {m.limitText}{m.state === "full" ? " (full)" : m.state === "near" ? " (near)" : ""}
        </li>
      ))}
    </ul>
  );
}

export const statusLabel = (s: SelfServeStatus) => STATUS_LABELS[s];
export { longDate };
