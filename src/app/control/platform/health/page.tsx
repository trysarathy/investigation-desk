import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { currentPrincipal } from "@/server/auth";
import { AccessDenied } from "@/server/tenant";
import { platformHealth, type PlatformHealth } from "@/server/ops/platform-health";
import { digestProblems } from "@/server/ops/digest";
import { SignOutButton } from "@/components/control/forms";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import { ProductMark } from "@/components/control/member-status";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { when } from "@/components/control/ui";

export const metadata: Metadata = { title: "Health · Platform console" };
export const dynamic = "force-dynamic";

const age = (seconds: number) => (seconds < 90 ? `${seconds} s` : seconds < 5400 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`);

/**
 * feat/ops-alerts: the platform console's HEALTH page, for a platform operator only (anyone else: not found). Last cron
 * runs, chain-check jobs queued and failed, the latest failed Xero postings, server errors in the last 24 hours, and
 * whether the database answers (src/server/ops/platform-health.ts). Read-only.
 */
export default async function PlatformHealthPage() {
  const p = await currentPrincipal(await headers());
  if (!p) redirect("/control/sign-in");
  const now = new Date();
  let h: PlatformHealth;
  try { h = await platformHealth(p, now); } catch (e) { if (e instanceof AccessDenied) notFound(); throw e; }
  const problems = h.database === "ok" ? digestProblems(h.counts, now) : ["the database did not answer"];
  return (
    <>
      <header className={x.bar}>
        <div className={x.barInner}>
          <div className={x.barLeft}>
            <ProductMark className={x.mark} />
            <p className={x.product}><span>Clearline Control<span className={x.barSub}>Platform console</span></span></p>
          </div>
          <div className={x.barRight}>
            <ThemeToggle />
            <p data-testid="signed-in-as">Signed in as <strong>{p.name}</strong> · Platform operator · <SignOutButton /></p>
          </div>
        </div>
      </header>
      <main className={x.page} id="main">
        <div className={x.head}>
          <div className={x.headText}>
            <p><Link href="/control/platform">← Platform console</Link></p>
            <h1 className={s.title}>Health</h1>
            <p data-testid="health-summary">{problems.length ? `Needs a look: ${problems.join("; ")}.` : "All clear."} Checked {when(h.checkedAt)}. Counts cover the last 24 hours.</p>
          </div>
        </div>

        <div className={x.grid2}>
          <section className={x.section} aria-labelledby="sys-h">
            <div className={x.sectionHead}><h2 id="sys-h">System</h2></div>
            <div className={x.card}>
              <dl className={x.kv} data-testid="health-system">
                <dt>Database</dt><dd data-testid="health-database">{h.database === "ok" ? "Reachable" : "Not reachable"}</dd>
                {h.database === "ok" ? (
                  <>
                    <dt>Last chain-check cron</dt><dd data-testid="health-cron">{h.counts.cron.chain_checks ? `${when(h.counts.cron.chain_checks.at)} · ${h.counts.cron.chain_checks.ok ? "ok" : "failed"} · ${h.counts.cron.chain_checks.processed} processed` : "Never recorded"}</dd>
                    <dt>Last daily digest</dt><dd>{h.counts.cron.ops_digest ? `${when(h.counts.cron.ops_digest.at)} · ${h.counts.cron.ops_digest.ok ? "sent" : "failed"}` : "Never sent"}</dd>
                    <dt>Cron passes failed</dt><dd>{h.counts.cron_failures}</dd>
                    <dt>Server errors</dt><dd data-testid="health-errors">{h.counts.errors}</dd>
                  </>
                ) : null}
              </dl>
            </div>
          </section>

          {h.database === "ok" ? (
            <section className={x.section} aria-labelledby="jobs-h">
              <div className={x.sectionHead}><h2 id="jobs-h">Chain checks</h2></div>
              <div className={x.card}>
                <dl className={x.kv} data-testid="health-jobs">
                  <dt>Queued</dt><dd data-testid="health-queued">{h.counts.chain_jobs_queued}{h.counts.chain_jobs_queued ? ` (oldest ${age(h.counts.chain_jobs_oldest_queued_seconds)})` : ""}</dd>
                  <dt>Running</dt><dd>{h.counts.chain_jobs_running}</dd>
                  <dt>Failed</dt><dd data-testid="health-failed">{h.counts.chain_jobs_failed}</dd>
                  <dt>Xero postings failed</dt><dd data-testid="health-xero">{h.counts.xero_drafts_failed}</dd>
                </dl>
              </div>
            </section>
          ) : null}
        </div>

        {h.database === "ok" ? (
          <>
            <section className={x.section} aria-labelledby="errs-h">
              <div className={x.sectionHead}><h2 id="errs-h">Server errors by kind</h2><p>Event, error type and code only. Full details are in the Vercel logs.</p></div>
              <div className={x.card}>
                {h.counts.errors_by_kind.length ? (
                  <dl className={x.kv} data-testid="health-error-kinds">
                    {h.counts.errors_by_kind.map((k) => (
                      <div key={`${k.event}-${k.type}-${k.code}`} style={{ display: "contents" }}>
                        <dt className={x.mono}>{k.event} · {k.type}{k.code ? ` (${k.code})` : ""}</dt><dd>{k.count} · last {when(k.last_at)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : <p className={x.note}>None.</p>}
              </div>
            </section>

            <section className={x.section} aria-labelledby="fj-h">
              <div className={x.sectionHead}><h2 id="fj-h">Latest failed chain checks</h2></div>
              <div className={x.card}>
                {h.failedChainJobs.length ? (
                  <dl className={x.kv} data-testid="health-failed-jobs">
                    {h.failedChainJobs.map((j, i) => (
                      <div key={i} style={{ display: "contents" }}>
                        <dt className={x.mono}>{when(j.finished_at)} · {j.org} · {j.entity}</dt><dd>{j.error ?? "No reason stored"} ({j.attempts} attempt{j.attempts === 1 ? "" : "s"})</dd>
                      </div>
                    ))}
                  </dl>
                ) : <p className={x.note}>None.</p>}
              </div>
            </section>

            <section className={x.section} aria-labelledby="fx-h">
              <div className={x.sectionHead}><h2 id="fx-h">Latest failed Xero postings</h2></div>
              <div className={x.card}>
                {h.failedXeroDrafts.length ? (
                  <dl className={x.kv} data-testid="health-failed-xero">
                    {h.failedXeroDrafts.map((d, i) => (
                      <div key={i} style={{ display: "contents" }}>
                        <dt className={x.mono}>{when(d.at)} · {d.org} · {d.entity}</dt><dd>{d.error ?? "No reason stored"} ({d.attempts} attempt{d.attempts === 1 ? "" : "s"})</dd>
                      </div>
                    ))}
                  </dl>
                ) : <p className={x.note}>None.</p>}
              </div>
            </section>
          </>
        ) : null}
      </main>
    </>
  );
}
