import type { Metadata } from "next";
import { merchantMember } from "@/server/merchant-page";
import { apiRequestTotals, listApiKeys, listApiRequests, managesApiKeys } from "@/server/api-keys";
import { webhooksView } from "@/server/webhooks";
import { apiLogResult } from "@/lib/clearline/api-keys";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import d from "@/components/merchant/developers.module.css";
import { DeveloperTabs } from "@/components/merchant/developer-tabs";
import { Mono } from "@/components/ui";
import { StaticTable } from "@/components/merchant/StaticTable";
import { DataChip } from "@/components/merchant/ui";
import { dataAsOf } from "@/server/merchant-ui";
import { sampleDevelopers } from "@/lib/clearline/sample-developers";

export const metadata: Metadata = { title: "API logs" };

/**
 * v4 M5 (mockup 07-developers, the "Logs" tab; B121): every /v1 request made with one of this organisation's keys, newest
 * first, kept 30 days (drizzle/0133). Only the path is kept: no query string, no key, no caller address. A request with no
 * working key belongs to no organisation, so it is not here. Same reader as the key list: an Admin with every entity.
 */
export default async function ApiLogsPage() {
  const { ctx, shell } = await merchantMember();
  const manage = managesApiKeys(ctx);
  // B286: a Viewer of the sample company (every public-demo visitor) sees the fixed example, as on the API keys tab
  const sample = !manage && shell.dataMode === "sample_company" ? sampleDevelopers(Date.parse(dataAsOf(shell.entities) ?? "") || Date.now()) : null;
  const [rows, keys, hooks, totals] = manage ? await Promise.all([listApiRequests(ctx), listApiKeys(ctx), webhooksView(ctx), apiRequestTotals(ctx)])
    : sample ? [sample.requests, sample.keys, { endpoints: sample.endpoints }, null] : [[], [], null, null];
  const working = sample ? sample.keys.length : keys.filter((k) => "status" in k && (k.status === "active" || k.status === "stopping")).length;
  // B381: the counts cover every request the log keeps, not only the newest ones listed (the sample has only its list)
  const total = totals?.total ?? rows.length;
  const refused = totals?.refused ?? rows.filter((r) => !apiLogResult(r.status).ok).length;
  return (
    <>
      <p className={o.crumb}>Setup / Developers</p>
      <div className={w.head}>
        <h1 className={s.title}>Developers <span className={m.titleCount}>API v1 · read-only scopes</span></h1>
        {/* B141: every request the log keeps (30 days), not only the newest shown here; same reader, Admin only */}
        {manage && rows.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${w.export}`} href="/api/control/merchant/exports/api-requests" download data-testid="export-api-logs-csv">Export CSV</a> : null}
      </div>
      {!manage && !sample ? <p className={s.small} data-testid="api-logs-note">An Admin with access to every entity sees the API request log.</p> : (
        <>
          <DeveloperTabs current="logs" keys={working} hooks={hooks?.endpoints.length ?? 0} />
          {sample ? <p className={s.row} data-testid="developers-sample-label"><DataChip label={shell.label} /><span className={s.small}>Example requests of the fictional sample company. They are not real: no key here can read data.</span></p> : null}
          <section className={`${o.card} ${d.keys} ${d.logs}`} aria-labelledby="logs-h" data-testid="api-logs">
            <h2 className={o.hd} id="logs-h">API requests <span className={o.r} data-testid="api-logs-counts">{total ? `${total} ${total === 1 ? "request" : "requests"} · ${refused} refused · ` : ""}last 30 days · UTC</span></h2>
            {/* B381: the newest ones only; say so rather than cut the list quietly (Export CSV has every one) */}
            {total > rows.length ? <p className={`${s.small} ${d.capped}`} data-testid="api-logs-capped">Showing the newest {rows.length} of {total} requests. Export CSV has all of them.</p> : null}
            {rows.length === 0 ? <p className={o.empty} data-testid="api-logs-empty">No request yet. Each call made with one of your API keys is listed here, with its answer and how long it took.</p> : (
              // B197: a StaticTable like every other Control list (sort, filter, hide a column kept per person, pages of 50);
              // newest first as the server reads them (no initial sort, so requests in the same second keep that order)
              <div className={o.scroll} role="region" aria-label="API requests table" tabIndex={0}>
                <StaticTable label="API requests" filterLabel="Filter requests" testId="api-logs-table" pageSize={50}
                  columnsKey={`clearline:developers-api-logs:columns:${ctx.orgId}:${ctx.userId}`}
                  columns={[
                    { id: "at", header: "Time", sortable: true, rowHeader: true, hideable: false },
                    { id: "key", header: "Key", sortable: true },
                    { id: "request", header: "Request", sortable: true },
                    { id: "response", header: "Response", sortable: true },
                    { id: "duration", header: "Duration", numeric: true, sortable: true },
                  ]}
                  rows={rows.map((r) => {
                    const res = apiLogResult(r.status);
                    return {
                      key: String(r.id), testId: "api-log-row",
                      sort: { at: r.at, key: `${r.keyName} ${r.key}`, request: `${r.method} ${r.path}`, response: `${r.status} · ${res.label}`, duration: r.durationMs },
                      cells: {
                        at: <><Mono>{r.at.slice(11, 19)}</Mono><span className={w.sub}>{r.at.slice(0, 10)}</span></>,
                        key: <>{r.keyName}<span className={w.sub}><Mono>{r.key}</Mono></span></>,
                        request: <Mono>{r.method} {r.path}</Mono>,
                        response: <span className={res.ok ? o.stOk : o.stBreak}>{r.status} · {res.label}</span>,
                        duration: <Mono>{r.durationMs} ms</Mono>,
                      },
                    };
                  })} />
              </div>
            )}
          </section>
          <p className={`${s.small} ${d.keys}`}>Only the path is kept, never the query, the key or the caller&apos;s address. Requests sent without a working key belong to no organisation and are not listed.</p>
        </>
      )}
    </>
  );
}
