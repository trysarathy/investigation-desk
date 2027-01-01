/* eslint-disable @next/next/no-html-link-for-pages -- plain links on purpose: every merchant page is a full load rendered on the server */
import type { Metadata } from "next";
import { can } from "@/server/authz";
import { merchantMember } from "@/server/merchant-page";
import { DEFAULT_LOCAL_TIME, RULE_NOTICES_SHOWN, listRuns } from "@/server/runs";
import { RUN_STAGES } from "@/server/merchant";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { ScheduleForm } from "@/components/merchant/forms";
import { RunReconciliationLive } from "@/components/merchant/run-progress";
import { ChainCheckProgress } from "@/components/merchant/chain-checks";
import { entityChainProgress } from "@/server/chain-checks";
import { StaticTable } from "@/components/merchant/StaticTable";
import { Mono } from "@/components/ui";
import g from "@/components/merchant/screens-g2.module.css";
import { JobQueue, QueueRun } from "@/components/merchant/job-queue";
import { listJobs } from "@/server/job-queue";
import { Chip, Empty, whenIn } from "@/components/merchant/ui";
import { NoEntity } from "@/components/merchant/no-entity";
import { when } from "@/components/control/ui";
import { RUN_TRIGGER_LABEL as TRIGGER } from "@/lib/clearline/merchant/runs-view";

export const metadata: Metadata = { title: "Runs" };

const DECISION: Record<string, string> = { matched: "Matched", matched_with_difference: "Matched with difference", suggested_for_review: "Suggested for review", exception: "Exception" };
const offset = (min: number) => `UTC${min >= 0 ? "+" : "−"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}:${String(Math.abs(min) % 60).padStart(2, "0")}`;

function Status({ status, code }: { status: string; code: string | null }) {
  if (status === "no_change") return <Chip testId="run-status">No change</Chip>;
  if (status === "failed") return <Chip tone="warn" testId="run-status">Failed · {code}</Chip>;
  return <Chip tone="ok" testId="run-status">Changed</Chip>;
}

/** Every reconciliation run of the organisation: when, why, under which rules, and what it decided. */
export default async function RunsPage() {
  const { ctx, shell } = await merchantMember();
  const v = await listRuns(ctx);
  const queue = await listJobs(ctx, { limit: 20 });
  const mayRun = can(ctx.role, "merchant_reconcile");
  const ents = shell.entities;
  // feat/chain-live: each entity's chain checks (x of y checked), followed live while they run
  const progress = new Map(await Promise.all(ents.map(async (e) => [e.id, await entityChainProgress(ctx, e.id)] as const)));
  return (
    <>
      <h1 className={s.title}>Runs</h1>
      <p className={s.lede}>Each reconciliation run: when it ran, why, under which rules, and what it decided. A run on the same data under the same rules writes nothing and says &ldquo;No change&rdquo;. Payments a person closed are never changed by a run.</p>
      {can(ctx.role, "merchant_upload") ? <p><a className={m.cta} href="/control/merchant/uploads" data-testid="runs-upload-files">Upload files</a></p> : null}

      <section className={s.section} aria-labelledby="schedule-h">
        <h2 className={s.h2} id="schedule-h">Daily schedule</h2>
        <p className={s.small}>Rules in force: <span className={s.mono} data-testid="rule-set-version">{v.ruleSetVersion}</span>. When the rules or an entity&rsquo;s matching policy change, its next pass re-runs the payments nobody has closed.</p>
        {ents.length === 0 ? <NoEntity role={ctx.role} /> : (
          <div className={m.cols2}>{ents.map((e) => {
            const sc = v.schedules.find((x) => x.entityId === e.id);
            return (
              <article className={s.panel} key={e.id} aria-labelledby={`sch-${e.id}`}>
                <h3 className={s.h3} id={`sch-${e.id}`}>{e.name} <span className={s.mono}>{e.id}</span></h3>
                <p className={s.small} data-testid={`schedule-${e.id}`}>{sc?.enabled ? `Every day at ${sc.localTime} merchant time (${offset(e.utcOffsetMinutes)}), run for ${sc.runAsName ?? "a member"}.` : "No daily run. Runs happen when someone reconciles."}</p>
                {mayRun ? (
                  <>
                    <ScheduleForm entityId={e.id} localTime={sc?.localTime ?? DEFAULT_LOCAL_TIME} enabled={sc?.enabled ?? false} />
                    <RunReconciliationLive entityId={e.id} entityName={e.name} steps={RUN_STAGES} />
                    {progress.get(e.id) ? <ChainCheckProgress entityId={e.id} initial={progress.get(e.id)!} mayRun={mayRun} /> : null}
                    <QueueRun entityId={e.id} />
                  </>
                ) : null}
              </article>
            );
          })}</div>
        )}
        {mayRun ? <p className={s.small}>A daily run acts for the person who set it and stops if their access is removed. It needs the job worker running (<span className={s.mono}>npm run worker</span>).</p> : <p className={s.small}>Payment Operations or Finance set the daily run.</p>}
      </section>

      <section className={s.section} aria-labelledby="queue-h">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="queue-h">Job queue</h2>
          {/* B253: the newest jobs (up to 100; the table follows 20), entity scope applied; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && queue.jobs.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/jobs" download data-testid="export-jobs-csv">Export CSV</a> : null}
        </div>
        <p className={s.small}>Runs in the background are done by the worker, one stage at a time; this list follows them live. A job that fails is retried with a growing wait, and after its last attempt it stays here as failed with its error code until an operator re-queues it.</p>
        <JobQueue initial={queue.jobs} steps={RUN_STAGES} />
      </section>

      <section className={s.section} aria-labelledby="runs-h">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="runs-h">Recent runs</h2>
          {/* B144, B379: every run the member may see (the table lists the newest 50), entity scope applied; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && v.runs.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/runs" download data-testid="export-runs-csv">Export CSV</a> : null}
        </div>
        {/* B379: the newest 50 only; say so, with the full count, rather than cut the list quietly */}
        {v.runsTotal > v.runs.length ? <p className={s.small} data-testid="runs-capped">Showing the newest {v.runs.length} of {v.runsTotal.toLocaleString("en-GB")} runs.{can(ctx.role, "merchant_export") ? " Export CSV has all of them." : ""}</p> : null}
        {v.runs.length === 0 ? <Empty>No runs yet.</Empty> : (
          <div role="region" aria-label="Runs table" tabIndex={0} className={g.region}>
            <StaticTable label="Recent runs" filterLabel="Filter runs" testId="runs-table" columnsKey={`clearline:runs:columns:${ctx.orgId}:${ctx.userId}`}
              columns={[
                { id: "started", header: "Started", sortable: true, hideable: false },
                { id: "entity", header: "Entity", sortable: true },
                { id: "trigger", header: "Trigger", sortable: true },
                { id: "status", header: "Status", sortable: true },
                // B323 (mockup 02: every column whole at 1440 px, one line a row): the rule set ("rc6-merchant-engine/1#…") is the
                // same as "Rules in force" above on almost every run, so its column starts hidden (Columns shows it, the CSV has
                // it), and the multi-word count headers wrap between words (B285's fitCell); no column is cut at the card's edge
                { id: "rules", header: "Rules and policy", sortable: true, defaultHidden: true },
                { id: "matched", header: "Matched", numeric: true, sortable: true },
                { id: "diff", header: "With difference", numeric: true, sortable: true, className: m.fitCell },
                { id: "review", header: "Review", numeric: true, sortable: true },
                { id: "exceptions", header: "Exceptions", numeric: true, sortable: true },
                { id: "unpaid", header: "Unpaid", numeric: true, sortable: true },
                { id: "kept", header: "Closed, kept", numeric: true, sortable: true, className: m.fitCell },
                { id: "notices", header: "Rule-change notices", numeric: true, sortable: true, className: m.fitCell },
              ]}
              rows={v.runs.map((r) => ({
                key: r.id, testId: "run-row",
                sort: { started: String(r.startedAt), entity: r.entityId, trigger: TRIGGER[r.trigger] ?? r.trigger, status: r.status, rules: `${r.ruleSetVersion} r${r.policyRevision}`,
                  matched: r.counts.matched, diff: r.counts.withDifference, review: r.counts.review, exceptions: r.counts.exceptions, unpaid: r.counts.unpaid, kept: r.counts.kept, notices: r.counts.notices },
                cells: {
                  started: <Mono>{whenIn(r.startedAt, shell.entities.find((e) => e.id === r.entityId))}</Mono>,
                  entity: <Mono>{r.entityId}</Mono>,
                  trigger: TRIGGER[r.trigger] ?? r.trigger,
                  status: <Status status={r.status} code={r.errorCode} />,
                  rules: <><Mono>{r.ruleSetVersion}</Mono> · policy r{r.policyRevision}</>,
                  matched: r.counts.matched, diff: r.counts.withDifference, review: r.counts.review, exceptions: r.counts.exceptions, unpaid: r.counts.unpaid, kept: r.counts.kept, notices: r.counts.notices,
                },
              }))} />
          </div>
        )}
      </section>

      <section className={s.section} aria-labelledby="notices-h">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="notices-h">Rule change would differ</h2>
          {/* B258: the same notices, entity scope applied; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && v.notices.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/rule-notices" download data-testid="export-rule-notices-csv">Export CSV</a> : null}
        </div>
        <p className={s.small}>A payment a person closed keeps its decision. When newer rules or policy would decide it differently, it is listed here for a person to look at; nothing was changed.</p>
        {/* B370: the newest 100 only; say so rather than cut the list quietly */}
        {v.noticesCapped ? <p className={s.small} data-testid="rule-notices-capped">Showing the newest {RULE_NOTICES_SHOWN} notices.</p> : null}
        {v.notices.length === 0 ? <Empty>No closed payment would be decided differently.</Empty> : (
          <div className={g.region} role="region" aria-label="Rule-change notices" tabIndex={0}>
            <StaticTable label="Rule-change notices" filterLabel="Filter notices" filterable testId="rule-notices-table" columnsKey={`clearline:rule-notices:columns:${ctx.orgId}:${ctx.userId}`}
              columns={[
                { id: "payment", header: "Payment", sortable: true, hideable: false, rowHeader: true },
                { id: "kept", header: "Decision kept", sortable: true },
                { id: "now", header: "Would now be", sortable: true },
                { id: "rules", header: "Rules and policy", sortable: true },
                { id: "at", header: "Noticed", sortable: true },
              ]}
              rows={v.notices.map((x) => ({
                key: x.id, testId: "rule-notice-row",
                sort: { payment: x.orderId, kept: `${DECISION[x.storedDecision] ?? x.storedDecision} ${x.storedRuleId}`, now: `${DECISION[x.newDecision] ?? x.newDecision} ${x.newRuleId}`, rules: `${x.ruleSetVersion} r${x.policyRevision}`, at: x.at },
                cells: {
                  payment: <a href={`/control/merchant/payments/${encodeURIComponent(x.orderId)}`}>{x.orderId}</a>,
                  kept: <>{DECISION[x.storedDecision] ?? x.storedDecision} <span className={s.mono}>{x.storedRuleId}</span></>,
                  now: <>{DECISION[x.newDecision] ?? x.newDecision} <span className={s.mono}>{x.newRuleId}</span></>,
                  rules: <><span className={s.mono}>{x.ruleSetVersion}</span> · policy r{x.policyRevision}</>,
                  at: when(x.at),
                },
              }))} />
          </div>
        )}
      </section>
    </>
  );
}
