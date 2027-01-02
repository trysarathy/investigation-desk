import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { contrast, themeVars } from "@/lib/clearline/merchant/theme";
import { can, ROLE_LABELS } from "@/server/authz";
import { merchantSettings } from "@/server/provider";
import { merchantMember } from "@/server/merchant-page";
import { uploadsOverview } from "@/server/upload-ui";
import { retentionProof } from "@/server/retention-proof";
import { RetentionForm } from "@/components/merchant/upload-review-forms";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import x from "@/components/control/screens.module.css";
import g from "@/components/merchant/screens-g2.module.css";
import { AgeTargetsForm, DepthForm, GrantForm, PolicyForm } from "@/components/merchant/forms";
import { Chip, Empty, fiat, one, whenIn } from "@/components/merchant/ui";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import { AuditTable } from "@/components/merchant/admin-tables";
import { DepthTable } from "@/components/merchant/DepthTable";
import { StaticTable } from "@/components/merchant/StaticTable";
import { Mono } from "@/components/ui";
import { auditBadge } from "@/lib/clearline/integrity/audit-badge";
import { integrityStatus } from "@/server/integrity/status";
import { auditLogPage, listOrgUsers } from "@/server/org-admin";
import { ratesView } from "@/server/rates";
import { RateForm } from "@/components/merchant/rate-form";
import { rateText } from "@/lib/clearline/merchant/daily-rate";
import { depthsView } from "@/server/wallets";
import { depthSettings } from "@/server/org-depths";
import { auditActor, dutyRows, gmtOffset, LEDGER_LABEL, MERCHANT_ROLES, SETTINGS_TAB_LABEL, settingsTab, settingsTabsFor, type SettingsTab } from "@/server/settings-view";
import { UsageMeters } from "@/components/self-serve/Workspace";
import { selfServeWorkspace, supportContact } from "@/server/self-serve/workspace";
import { longDate } from "@/lib/clearline/self-serve/limits";

export const metadata: Metadata = { title: "Settings" };

type Member = Awaited<ReturnType<typeof merchantMember>>;
const PATH = "/control/merchant/settings";
const href = (t: SettingsTab) => (t === "org" ? PATH : `${PATH}?tab=${t}`);

async function Organisation({ ctx, shell }: Member) {
  const th = shell.theme;
  // v1/self-serve part B: a self-serve workspace's limits and usage (null for every other organisation: nothing shown)
  const [v, ws] = await Promise.all([merchantSettings(ctx), selfServeWorkspace(ctx)]);
  return (
    <>
      <section className={x.section} aria-labelledby="org-h">
        <div className={x.sectionHead}><h2 id="org-h">Organisation</h2></div>
        <div className={x.card}>
          <dl className={x.kv} data-testid="settings-org">
            <dt>Name</dt><dd>{ctx.orgName}</dd>
            <dt>Data</dt><dd>{shell.label}</dd>
            <dt>Entities you can see</dt><dd><a href={href("entities")}>{shell.entities.length}</a></dd>
            <dt>Your role</dt><dd>{ROLE_LABELS[ctx.role]}</dd>
            <dt>What Clearline can do</dt><dd>Read only. It never holds keys, signs transactions or moves funds. <a href="/control/merchant/data-security">How Clearline handles your data</a> · <a href="/control/security">Your sign-in security</a></dd>
          </dl>
        </div>
      </section>

      {ws ? (
        <section className={x.section} aria-labelledby="limits" data-testid="workspace-limits">
          <div className={x.sectionHead}>
            <h2 id="limits">Workspace limits</h2>
            <p>What this workspace may hold. Payment rows are orders and invoices, provider payment records, settlement lines, bank statement lines and accounting-ledger invoices, however they arrived; members count people with access and pending invitations.</p>
          </div>
          <div className={`${x.card} ${x.formCard}`}>
            <UsageMeters usage={ws.usage} limits={ws.limits} />
            <p className={x.note}>When a limit is reached, the upload, import or invitation that would pass it is refused and nothing else changes. To raise a limit, contact Clearline: {supportContact()}.</p>
            <p className={x.note} data-testid="workspace-activity">A workspace nobody signs in to for 30 days gets a warning, and is deleted with all its data 45 days after the last sign-in. Last sign-in: {longDate(ws.lastActiveAt)}.</p>
          </div>
        </section>
      ) : null}

      <section className={x.section} aria-labelledby="access">
        <div className={x.sectionHead}><h2 id="access">Provider access</h2></div>
        {!v.hasProvider ? <p className={x.note}>This organisation is not served by a provider.</p> : (
          <div className={x.card}>
            <p data-testid="grant-scope">{v.grantScope === "full" ? <><Chip tone="info">Full access</Chip> Your provider can read this merchant&rsquo;s payments, exceptions and evidence (read-only).</> : <><Chip>Aggregates only</Chip> Your provider sees totals (payments, auto-match rate, exceptions, last ingestion), never your records.</>}</p>
            {can(ctx.role, "manage_members") ? <GrantForm scope={v.grantScope} /> : <p className={x.note}>Your Admin decides this.</p>}
          </div>
        )}
      </section>

      <section className={x.section} aria-labelledby="theme">
        <div className={x.sectionHead}><h2 id="theme">Your provider&rsquo;s theme</h2></div>
        <p className={x.note}>These screens carry {shell.providerName ?? "your provider"}&rsquo;s name, logo placeholder and colours; Clearline appears only in small print. The provider sets them; this is a preview.</p>
        <div className={m.themeCard} data-testid="theme-preview" style={themeVars(th) as CSSProperties}>
          <div className={`${m.themeBar} ${m.brandBar}`}>
            <span className={m.logo} role="img" aria-label={th.logoAlt}>{th.logoText}</span>
            <div><p className={m.brandName}>{th.name}</p><p className={m.brandSub}>Merchant reconciliation · {ctx.orgName}</p></div>
          </div>
          <ul className={m.swatches}>
            <li><span className={m.swatch} style={{ background: th.primary }} aria-hidden="true" />Primary <span className={x.mono}>{th.primary}</span></li>
            <li><span className={m.swatch} style={{ background: th.accent }} aria-hidden="true" />Accent <span className={x.mono}>{th.accent}</span></li>
            <li>Text on primary <span className={x.mono}>{th.onPrimary}</span>: contrast <span className={x.mono}>{contrast(th.primary, th.onPrimary).toFixed(2)}:1</span> (AA needs 4.5:1)</li>
          </ul>
          <p className={`${s.small} ${m.themeBar}`}><span className={m.demoChip}>{shell.label}</span><span className={m.powered}>powered by Clearline</span></p>
        </div>
      </section>
    </>
  );
}

function Members({ ctx }: Pick<Member, "ctx">) {
  const admin = can(ctx.role, "manage_members");
  return (
    <section className={x.section} aria-labelledby="roles-h">
      <div className={x.sectionHead}>
        <h2 id="roles-h">What each role may do</h2>
        <p>The server checks these on every request. Nobody approves their own request, whatever their role.</p>
      </div>
      <div className={o.card}>
        <div className={o.scroll} tabIndex={0} role="region" aria-label="Roles table, scrolls sideways">
          <table className={`${o.table} ${w.depth}`} data-testid="roles-table">
            <thead><tr><th scope="col">Duty</th>{MERCHANT_ROLES.map((r) => <th scope="col" key={r}>{ROLE_LABELS[r]}{r === ctx.role ? " (you)" : ""}</th>)}</tr></thead>
            <tbody>{dutyRows().map((d) => <tr key={d.duty}><th scope="row" className={w.duty}>{d.duty}</th>{d.roles.map((r) => <td key={r.role}>{r.allowed ? <span className={o.stOk}>Yes</span> : <span className={o.muted}>No</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </div>
      <p className={x.note} data-testid="members-link">{admin ? <>Invite people, change who has access and sign someone out on <a href="/control/merchant/admin">Roles &amp; access</a>.</> : "An Admin of your organisation invites people and changes roles."}</p>
    </section>
  );
}

function Entities({ ctx, shell }: Member) {
  const columns = [
    { id: "name", header: "Entity", sortable: true, hideable: false, rowHeader: true }, { id: "id", header: "ID", sortable: true },
    { id: "currency", header: "Books in", sortable: true }, { id: "ledger", header: "Accounting system", sortable: true },
    { id: "day", header: "Day starts at" }, { id: "months", header: "Months with payments", numeric: true, sortable: true },
  ];
  return (
    <section className={x.section} aria-labelledby="entities-h">
      <div className={x.sectionHead}>
        <h2 id="entities-h">Entities</h2>
        <p>Each entity keeps its own books, currency and matching rules.</p>
        {can(ctx.role, "merchant_export") && shell.entities.length > 0 ? <a className={`${s.button} ${s.buttonSecondary}`} href="/api/control/merchant/exports/entities" download data-testid="export-entities-csv">Export CSV</a> : null}
      </div>
      {shell.entities.length === 0 ? <Empty>No entities yet.</Empty> : (
        <StaticTable columns={columns} label="Entities" filterLabel="Search entities" columnsKey={`clearline:entities:columns:${ctx.orgId}:${ctx.userId}`} rows={shell.entities.map((e) => ({
          key: e.id, testId: "entity-row", filter: e.timezone,
          cells: { name: e.name, id: <Mono>{e.id}</Mono>, currency: e.currency, ledger: LEDGER_LABEL[e.ledger] ?? e.ledger, day: <>00:00 <Mono>{gmtOffset(e.utcOffsetMinutes)}</Mono> <span className={s.muted}>{e.timezone}</span></>, months: <Mono>{e.months.length}</Mono> },
          sort: { name: e.name, id: e.id, currency: e.currency, ledger: LEDGER_LABEL[e.ledger] ?? e.ledger, months: e.months.length },
        }))} />
      )}
    </section>
  );
}

async function Rules({ ctx, shell }: Member) {
  const v = await merchantSettings(ctx);
  const isAdmin = can(ctx.role, "manage_policy");
  const prop = v.proposal?.policyDefaults ?? null;
  return (
    <>
      <section className={x.section} aria-labelledby="policy">
        <div className={x.sectionHead}>
          <h2 id="policy">Matching policy</h2>
          <p>An amount inside the band is shown as a typed difference for review; an amount alone never closes a match.</p>
        </div>
        {v.proposal ? (
          <div className={x.card} data-testid="provider-proposal">
            <p><strong>{v.proposal.providerName} proposes</strong> (revision {v.proposal.revision}): {prop ? `${prop.toleranceBps} bps of the invoice, capped at ${(Number(prop.toleranceAbsMinor) / 100).toFixed(2)}; write-offs up to ${(Number(prop.writeoffThresholdMinor) / 100).toFixed(2)}; imported bank lines ${prop.allowImportedBankLinesAsVerified ? "may" : "may not"} verify settlement.` : "no policy defaults yet."} {v.proposal.mappedColumns ? `Export column mapping: ${v.proposal.mappedColumns} columns.` : ""}</p>
            <p className={x.note}>A proposal only. Your Admin decides; nothing changes until they save a policy below.</p>
          </div>
        ) : <p className={x.note}>Your provider has not proposed defaults.</p>}
        {v.policies.length === 0 ? <Empty>No entities yet.</Empty> : (
          <div className={x.grid2}>{v.policies.map((p) => (
            <article className={x.card} key={p.entityId} aria-labelledby={`pol-${p.entityId}`}>
              <div className={x.cardHead}>
                <h3 id={`pol-${p.entityId}`}>{p.name} <span className={x.mono}>{p.entityId}</span></h3>
                {isAdmin ? null : <Chip>Read-only for {ROLE_LABELS[ctx.role]}</Chip>}
              </div>
              <dl className={x.kv}>
                <dt>Revision</dt><dd><span className={x.mono}>{p.revision}</span>, {whenIn(p.updatedAt, shell.entities.find((e) => e.id === p.entityId))}</dd>
                <dt>Tolerance</dt><dd>Band = the {p.toleranceCombine === "smaller" ? "smaller" : "larger"} of <span className={x.mono}>{p.toleranceBps} bps</span> and <span className={x.mono}>{fiat(p.toleranceAbsMinor, p.currency)}</span></dd>
                <dt>Write-offs</dt><dd>Up to <span className={x.mono}>{fiat(p.writeoffThresholdMinor, p.currency)}</span></dd>
                <dt>Imported bank lines</dt><dd>{p.allowImportedBankLinesAsVerified ? <Chip tone="warn">may verify settlement</Chip> : "never verify settlement alone"}</dd>
              </dl>
              {isAdmin ? <PolicyForm entityId={p.entityId} revision={p.revision} current={p} /> : null}
            </article>
          ))}</div>
        )}
      </section>

      <section className={x.section} aria-labelledby="targets-h" data-testid="age-targets-settings">
        <div className={x.sectionHead}>
          <h2 id="targets-h">Exception age targets</h2>
          <p>How many days an exception may stay open before the Exceptions screen marks it over target. Saving makes a new revision of the entity&rsquo;s policy; matching does not change.</p>
        </div>
        {v.policies.length === 0 ? <Empty>No entities yet.</Empty> : (
          <div className={x.grid2}>{v.policies.map((p) => (
            <article className={x.card} key={p.entityId} aria-labelledby={`tgt-${p.entityId}`}>
              <div className={x.cardHead}><h3 id={`tgt-${p.entityId}`}>{p.name} <span className={x.mono}>{p.entityId}</span></h3></div>
              <dl className={x.kv} data-testid="age-targets">
                <dt>Underpayments</dt><dd><span className={x.mono}>{p.ageTargets.underpayment}</span> {p.ageTargets.underpayment === 1 ? "day" : "days"}</dd>
                <dt>Unidentified payments</dt><dd><span className={x.mono}>{p.ageTargets.unidentified}</span> {p.ageTargets.unidentified === 1 ? "day" : "days"}</dd>
                <dt>Every other type</dt><dd><span className={x.mono}>{p.ageTargets.other}</span> {p.ageTargets.other === 1 ? "day" : "days"}</dd>
              </dl>
              {isAdmin ? <AgeTargetsForm entityId={p.entityId} revision={p.revision} current={p.ageTargets} /> : <p className={x.note}>Your Admin sets these.</p>}
            </article>
          ))}</div>
        )}
      </section>
    </>
  );
}

/** v4 P3 (B100): the recorded token rates, those waiting for approval, and the form to propose one. */
async function Rates({ ctx, shell }: Member) {
  const v = await ratesView(ctx), ent = (id: string | null) => shell.entities.find((e) => e.id === id);
  const columns = [
    { id: "from", header: "From", sortable: true, hideable: false, rowHeader: true }, { id: "rate", header: "Rate", sortable: true },
    { id: "source", header: "Source", sortable: true }, { id: "entity", header: "Entity", sortable: true },
  ];
  return (
    <>
      <section className={x.section} aria-labelledby="rates-h">
        <div className={x.sectionHead}>
          <h2 id="rates-h">Exchange rates</h2>
          <p>A stablecoin is never assumed to be worth one dollar. A payment is valued at the latest rate recorded in the 24 hours before it; without one, no value is shown.</p>
          {can(ctx.role, "merchant_export") && v.recorded.length > 0 ? <a className={`${s.button} ${s.buttonSecondary}`} href="/api/control/merchant/exports/rates" download data-testid="export-rates-csv">Export CSV</a> : null}
        </div>
        {v.waiting.length ? (
          <div className={x.card} data-testid="rates-waiting">
            <p><strong>Waiting for approval</strong></p>
            <ul className={s.plainList}>{v.waiting.map((r) => <li key={r.id}><Mono>{rateText(r.pair, r.rate)}</Mono>, from {whenIn(r.observedAt, ent(r.entityId))} · {r.source}</li>)}</ul>
            <p className={x.note}>A different person decides on <a href="/control/merchant/approvals">Approvals</a>.</p>
          </div>
        ) : null}
        {v.recorded.length === 0 ? <Empty>No rate is recorded yet.</Empty> : (
          <StaticTable columns={columns} label="Recorded exchange rates" filterLabel="Search rates" columnsKey={`clearline:rates:columns:${ctx.orgId}:${ctx.userId}`} rows={v.recorded.map((r) => ({
            key: `${r.pair}|${r.source}|${r.observedAt}`, testId: "rate-row",
            cells: { from: whenIn(r.observedAt, ent(r.entityId)), rate: <Mono>{rateText(r.pair, r.rate)}</Mono>, source: r.source, entity: ent(r.entityId)?.name ?? "All entities" },
            sort: { from: r.observedAt, rate: `${r.pair} ${r.rate}`, source: r.source, entity: ent(r.entityId)?.name ?? "" },
          }))} />
        )}
        {v.total > v.recorded.length ? <p className={x.note} data-testid="rates-capped">Showing the newest {v.recorded.length} of {v.total} rates. Export CSV has every one.</p> : null}
      </section>
      <section className={x.section} aria-labelledby="rate-new">
        <div className={x.sectionHead}><h2 id="rate-new">Record a rate</h2><p>You propose it with its source; a different person approves it. A recorded rate is not changed later.</p></div>
        <div className={`${x.card} ${x.formCard}`}>
          {!v.canPropose ? <p className={x.note}>Payment Operations or Finance proposes a rate.</p> : shell.entities.length === 0 ? <p className={x.note}>Set up your company first.</p>
            : <RateForm symbols={v.symbols} currencies={v.currencies} entities={shell.entities.map((e) => ({ id: e.id, name: e.name, currency: e.currency, zone: gmtOffset(e.utcOffsetMinutes) }))} />}
        </div>
      </section>
    </>
  );
}

async function Retention({ ctx }: Pick<Member, "ctx">) {
  const up = await uploadsOverview(ctx);
  // feat/retention-cron: the deletion proof (recent retention passes, this organisation's counts), Admin only
  const proof = can(ctx.role, "manage_retention") ? await retentionProof(ctx) : null;
  return (
    <>
      <section className={x.section} aria-labelledby="retention">
        <div className={x.sectionHead}><h2 id="retention">Uploads and retention</h2></div>
        <div className={x.card}>
          <p data-testid="retention-days">Uploaded files, and the data derived only from them, are deleted after <strong>{up.retentionDays} days</strong>. Each upload shows its delete-after date on the <Link href="/control/merchant/uploads">Uploads</Link> page.</p>
          {can(ctx.role, "manage_retention") ? <RetentionForm days={up.retentionDays} /> : <p className={x.note}>Your Admin decides this.</p>}
          {proof ? (
            <div data-testid="retention-proof">
              <p className={x.note}>Uploaded files older than {up.retentionDays} days are deleted daily. Last run: {proof.runs[0] ? `${whenIn(proof.runs[0].finishedAt)} (${proof.runs[0].status === "done" ? "completed" : "failed"})` : "none yet"}.</p>
              {proof.overdue ? <p><Chip tone="warn">No successful deletion run in the last 48 hours</Chip></p> : null}
              {proof.runs.length === 0 ? <p className={x.note}>No deletion run has been recorded yet.</p> : (
                <table className={g.dense}>
                  <thead><tr><th scope="col">Ran</th><th scope="col">Status</th><th scope="col">Uploads deleted</th><th scope="col">Files removed</th><th scope="col">Rows removed</th></tr></thead>
                  <tbody>{proof.runs.map((r) => (
                    <tr key={r.finishedAt.toISOString()}><td>{whenIn(r.finishedAt)}</td><td>{r.status === "done" ? "Completed" : <Chip tone="warn">Failed</Chip>}</td><td>{r.uploads}</td><td>{r.files}</td><td>{r.rows}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}

async function AuditLog({ ctx, before }: Pick<Member, "ctx"> & { before: number | null }) {
  const [log, users, integ] = await Promise.all([auditLogPage(ctx, before ? { before } : {}), listOrgUsers(ctx), integrityStatus(ctx)]);
  const names = new Map(users.map((u) => [u.userId, u.name]));
  const badge = auditBadge(integ.chain);
  return (
    <section className={x.section} aria-labelledby="audit-h">
      <div className={x.sectionHead}>
        <h2 id="audit-h">Audit log</h2>
        <p>Newest first, 50 per page. Entries are only ever added, and each one carries the hash of the one before it.</p>
        {log.events.length > 0 ? <a className={`${s.button} ${s.buttonSecondary}`} href="/api/control/merchant/exports/audit-log" download data-testid="export-audit-csv">Export CSV</a> : null}
      </div>
      <p className={s.small} data-testid="audit-check"><span className={badge.tone === "ok" ? o.stOk : o.stBreak}><span aria-hidden="true">{badge.tone === "ok" ? "✓" : "!"}</span>&nbsp;{badge.text}</span> {badge.detail}</p>
      {log.events.length === 0 ? <Empty>No audit events.</Empty> : (
        <AuditTable rows={log.events.map((e) => ({ seq: e.seq, at: whenIn(e.at), action: e.action, subject: e.entityType ? `${e.entityType}:${e.entityId ?? ""}` : "—", actor: auditActor(e, names) }))} />
      )}
      <p className={x.links}>
        {before ? <a className={x.linkButton} href={href("audit")}>Newest</a> : null}
        {log.nextBefore ? <a className={x.linkButton} href={`${href("audit")}&before=${log.nextBefore}`}>Older events</a> : null}
      </p>
    </section>
  );
}

/** v4 M3b: Settings in tabs (?tab=). Each tab loads only what it shows; saving uses the same calls and checks as before. */
/** v4 (B134): the depths in use, and for an Admin with every entity a form to raise each network's depth. */
async function Depths({ ctx }: Pick<Member, "ctx">) {
  const [rows, settings] = await Promise.all([depthsView(ctx), depthSettings(ctx)]);
  const canEdit = can(ctx.role, "manage_policy") && ctx.entityScope === null;
  const on = settings.filter((d) => d.enabled);
  return (
    <>
      <DepthTable rows={rows} exportable={can(ctx.role, "merchant_export")} />
      <section className={x.section} aria-labelledby="own-depth-h" data-testid="own-depths">
        <div className={x.sectionHead}>
          <h2 id="own-depth-h">Your organisation&rsquo;s depth</h2>
          <p>Wait for more blocks than a network&rsquo;s minimum before a payment counts as final. A depth can be raised, never lowered below the minimum. Each change is written to the audit log.</p>
        </div>
        {on.length === 0 ? <Empty>No network is turned on yet.</Empty> : (
          <div className={x.grid2}>{on.map((d) => (
            <article className={x.card} key={d.network} aria-labelledby={`dep-${d.network}`}>
              <div className={x.cardHead}><h3 id={`dep-${d.network}`}>{d.displayName}</h3></div>
              <dl className={x.kv}>
                <dt>Minimum</dt><dd><span className={x.mono}>{d.floor.toLocaleString("en-US")}</span> blocks</dd>
                <dt>Yours</dt><dd>{d.own === null || d.own <= d.floor ? "The minimum" : <><span className={x.mono}>{d.own.toLocaleString("en-US")}</span> blocks</>}</dd>
              </dl>
              {canEdit ? <DepthForm network={d.network} label={d.displayName} floor={d.floor} current={Math.max(d.own ?? 0, d.floor)} revision={d.revision} />
                : <p className={x.note}>{can(ctx.role, "manage_policy") ? "An Admin with access to every entity sets this." : "Your Admin sets this."}</p>}
            </article>
          ))}</div>
        )}
      </section>
    </>
  );
}

export default async function MerchantSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const tab = settingsTab(one(sp.tab), ctx.role);
  const before = Number(one(sp.before) ?? "");
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Setup / Settings</p>
      <h1 className={s.title}>Settings</h1>
      <nav aria-label="Settings sections" data-testid="settings-tabs">
        <ul className={`${m.statusTabs} ${w.wrapTabs}`}>
          {settingsTabsFor(ctx.role).map((t) => <li key={t}><a href={href(t)} aria-current={t === tab ? "page" : undefined}>{SETTINGS_TAB_LABEL[t]}</a></li>)}
        </ul>
      </nav>
      {tab === "org" ? <Organisation ctx={ctx} shell={shell} /> : null}
      {tab === "members" ? <Members ctx={ctx} /> : null}
      {tab === "entities" ? <Entities ctx={ctx} shell={shell} /> : null}
      {tab === "rules" ? <Rules ctx={ctx} shell={shell} /> : null}
      {tab === "rates" ? <Rates ctx={ctx} shell={shell} /> : null}
      {tab === "depths" ? <Depths ctx={ctx} /> : null}
      {tab === "data" ? <Retention ctx={ctx} /> : null}
      {tab === "audit" ? <AuditLog ctx={ctx} before={Number.isInteger(before) && before > 0 ? before : null} /> : null}
    </>
  );
}
