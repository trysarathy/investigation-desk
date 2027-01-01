import type { Metadata } from "next";
import type { ReactNode } from "react";
import { merchantMember } from "@/server/merchant-page";
import { listApiKeys, managesApiKeys, type ApiKeyRow } from "@/server/api-keys";
import { webhooksView } from "@/server/webhooks";
import { dataAsOf } from "@/server/merchant-ui";
import { API_KEY_STATUS, maskedKey } from "@/lib/clearline/api-keys";
import { deliveriesDay, deliveriesHead, shortEndpoint, successRate, tryOk, tryResult } from "@/lib/clearline/api-v1/webhook-events";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import d from "@/components/merchant/developers.module.css";
import { FlashMessage } from "@/components/control/forms";
import { ActionButton } from "@/components/onboarding/forms";
import { AddWebhookForm, CreateApiKeyForm, RotateApiKey } from "@/components/merchant/ApiKeyForms";
import { StaticTable, type StaticColumn, type StaticRow } from "@/components/merchant/StaticTable";
import { ApiKeysCard } from "@/components/merchant/ApiKeysCard";
import { DeveloperTabs } from "@/components/merchant/developer-tabs";
import { Mono } from "@/components/ui";
import { initialsOf } from "@/lib/format";
import { DataChip } from "@/components/merchant/ui";
import { sampleDevelopers } from "@/lib/clearline/sample-developers";

export const metadata: Metadata = { title: "Developers" };
const FLASH = "api-keys";

const COLUMNS: StaticColumn[] = [
  { id: "name", header: "Name", sortable: true, rowHeader: true, hideable: false },
  { id: "key", header: "Key" },
  { id: "scopes", header: "Scopes", sortable: true },
  { id: "status", header: "Status", sortable: true },
  { id: "created", header: "Created", sortable: true },
  { id: "used", header: "Last used", sortable: true },
  { id: "expires", header: "Expires", sortable: true },
  { id: "change", header: "Change", hideable: false },
];
// B390 (mockup 07): the sample's example keys all work and cannot be changed, so its table has no Status and no Change column
const SAMPLE_COLUMNS = COLUMNS.filter((c) => c.id !== "change" && c.id !== "status");
const day = (iso: string) => iso.slice(0, 10), minute = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

function row(k: ApiKeyRow, readOnly = false): StaticRow {
  const works = !readOnly && (k.status === "active" || k.status === "stopping");
  const cells: Record<string, ReactNode> = {
    name: k.name,
    key: <Mono>{maskedKey(k.prefix, k.last4)}</Mono>,
    scopes: k.scopes.map((x) => <span key={x} className={d.scopeChip}>{x}</span>),
    status: <span className={k.status === "active" ? o.stOk : o.stN}>{API_KEY_STATUS[k.status]}</span>,
    // B391 (mockup 07: "12 Nov 2026 · AK"): Created on one line when the table has room; the person's full name is in the tooltip and for screen readers.
    // Last used keeps its time over its day: the table sizes its columns to their content, and one long date-and-time line pushed Rotate off a 1440 px screen in CI
    created: <span title={k.createdBy} data-testid="api-key-created">{day(k.createdAt)} · <span aria-hidden="true">{initialsOf(k.createdBy)}</span><span className={o.sr}>{k.createdBy}</span></span>,
    // Last used may still wrap at its spaces when the table is tight, so the Change column stays on screen (developers.spec)
    used: k.lastUsedAt ? <><Mono>{k.lastUsedAt.slice(11, 16)} UTC</Mono><span className={w.sub}>{day(k.lastUsedAt)}</span></> : "Never",
    expires: k.status === "stopping" ? minute(k.expiresAt) : day(k.expiresAt),
    change: works ? (
      <div className={d.actions}>
        {k.status === "active" ? <details className={w.remove}><summary>Rotate<span className={o.sr}> {k.name}</span></summary>
          <p>Makes a new key with the same scopes. This one keeps working for 24 hours, so you can swap it without a gap.</p><RotateApiKey keyId={k.id} /></details> : null}
        <details className={`${w.remove} ${d.danger}`}><summary>Revoke<span className={o.sr}> {k.name}</span></summary>
          <p>The key stops at once and cannot be restored.</p>
          <ActionButton flashKey={FLASH} url="/api/control/merchant/api-keys/revoke" body={{ keyId: k.id }} label="Revoke key" success="Saved: the key was revoked." variant="danger" /></details>
      </div>) : null,
  };
  return { key: k.id, testId: "api-key-row", cells, filter: `${k.prefix} ${k.last4}`,
    sort: { name: k.name, scopes: k.scopes.join(" "), status: k.status, created: k.createdAt, used: k.lastUsedAt, expires: k.expiresAt } };
}

type Webhooks = Pick<Awaited<ReturnType<typeof webhooksView>>, "waiting" | "triesTotal"> & { endpoints: Omit<Awaited<ReturnType<typeof webhooksView>>["endpoints"][number], "createdAt" | "createdBy">[]; tries: Omit<Awaited<ReturnType<typeof webhooksView>>["tries"][number], "state">[] };
const clock = (iso: string) => iso.slice(11, 19);

function Endpoints({ hooks, orgId, userId, readOnly = false }: { hooks: Webhooks; orgId: string; userId: string; readOnly?: boolean }) {
  return (
    <section className={o.card} aria-labelledby="hooks-h" data-testid="webhook-endpoints">
      <div className={d.cardHead}>
        <h2 className={d.cardTitle} id="hooks-h">Webhook endpoints</h2>
        {readOnly ? null : <>
          {hooks.endpoints.length > 0 ? <a className={`${o.btn} ${d.headEnd}`} href="/api/control/merchant/exports/webhook-endpoints" download data-testid="export-webhook-endpoints-csv">Export CSV</a> : null}
          <details className={`${w.add} ${hooks.endpoints.length > 0 ? "" : d.headEnd}`} data-testid="add-webhook"><summary className={o.btn}>+ Add endpoint</summary><div className={w.addForm}><AddWebhookForm /></div></details>
        </>}
      </div>
      {hooks.endpoints.length === 0 ? <p className={o.empty}>No endpoint yet. Add one and Clearline tells your system when a payment is matched or needs a person.</p> : (
        // B192: a StaticTable like every other Control list (sort, filter, hide a column kept per person, pages of 50)
        <div className={o.scroll} role="region" aria-label="Webhook endpoints table" tabIndex={0}>
          <StaticTable label="Webhook endpoints" filterLabel="Filter endpoints" testId="webhook-endpoints-table" pageSize={50} columnsKey={`clearline:developers-webhooks:columns:${orgId}:${userId}`}
            columns={[
              { id: "url", header: "Endpoint", sortable: true, rowHeader: true, hideable: false },
              { id: "events", header: "Events", sortable: true },
              { id: "rate", header: "24 h success", numeric: true, sortable: true },
              ...(readOnly ? [] : [{ id: "change", header: "Change", hideable: false }]),
            ]}
            rows={hooks.endpoints.map((e) => ({
              key: e.id, testId: "webhook-row",
              sort: { url: e.url, events: e.events.join(" "), rate: e.tries24h ? e.ok24h / e.tries24h : null },
              cells: {
                url: <span className={d.url} title={e.url}><Mono>{e.url}</Mono></span>,
                events: <span className={o.muted}>{e.events.map((v) => <span key={v} className={d.event}>{v}</span>)}</span>,
                rate: successRate(e.ok24h, e.tries24h) ?? <span className={o.muted}>Nothing sent</span>,
                change: readOnly ? null : <details className={`${w.remove} ${d.danger}`}><summary>Remove<span className={o.sr}> {e.url}</span></summary>
                  <p>Nothing more is sent here, including what is waiting.</p>
                  <ActionButton flashKey={FLASH} url="/api/control/merchant/webhooks/remove" body={{ endpointId: e.id }} label="Remove endpoint" success="Saved: the endpoint was removed." variant="danger" /></details>,
              },
            }))} />
        </div>)}
      <p className={w.note}>Signed with HMAC-SHA256 (<Mono>Clearline-Signature</Mono> header). A message carries ids and a status, never an amount or an address. Up to seven tries in 24 hours; the same event keeps its id.</p>
    </section>
  );
}

function Deliveries({ hooks, orgId, userId, readOnly = false }: { hooks: Webhooks; orgId: string; userId: string; readOnly?: boolean }) {
  const sameDay = deliveriesDay(hooks.tries) !== null;
  return (
    <section className={o.card} aria-labelledby="tries-h" data-testid="webhook-tries">
      <div className={d.cardHead}>
        <h2 className={d.cardTitle} id="tries-h">Recent deliveries</h2>
        <span className={o.r} data-testid="webhook-tries-head">{deliveriesHead(hooks.tries, hooks.waiting, hooks.triesTotal)}</span>
        {/* B143: every try the retry log holds, not only the newest 50 shown; same reader, Admin only */}
        {hooks.tries.length > 0 && !readOnly ? <a className={o.btn} href="/api/control/merchant/exports/webhook-deliveries" download data-testid="export-webhook-deliveries-csv">Export CSV</a> : null}
      </div>
      {/* B381: the newest 50 only; say so rather than cut the list quietly (Export CSV has every one) */}
      {hooks.triesTotal > hooks.tries.length ? <p className={`${s.small} ${d.capped}`} data-testid="webhook-tries-capped">Showing the newest {hooks.tries.length} of {hooks.triesTotal.toLocaleString("en-GB")} tries.{readOnly ? "" : " Export CSV has all of them."}</p> : null}
      {hooks.tries.length === 0 ? <p className={o.empty}>{hooks.waiting ? "Nothing sent yet. The first messages go out within a minute or two." : "Nothing sent yet. Each try is listed here with its answer."}</p> : (
        // B192: newest first as the server reads them (no initial sort, so tries in the same second keep that order)
        <div className={`${o.scroll} ${d.tries}`} role="region" aria-label="Recent deliveries table" tabIndex={0}>
          <StaticTable label="Recent deliveries" filterLabel="Filter deliveries" testId="webhook-tries-table" pageSize={50} columnsKey={`clearline:developers-deliveries:columns:${orgId}:${userId}`}
            columns={[
              { id: "at", header: "Time", sortable: true, rowHeader: true, hideable: false },
              { id: "event", header: "Event", sortable: true },
              { id: "url", header: "Endpoint", sortable: true },
              { id: "response", header: "Response", sortable: true },
              { id: "attempt", header: "Attempt", numeric: true, sortable: true },
            ]}
            rows={hooks.tries.map((x) => ({
              key: x.id, testId: "webhook-try",
              sort: { at: x.at, event: x.event, url: x.url, response: tryResult(x), attempt: x.attempt },
              cells: {
                // B306: one line, as in mockup 07; the day is in the card head when every try shares it
                at: <span className={d.oneLine} data-testid="webhook-try-time">{sameDay ? null : <>{day(x.at)} </>}<Mono>{clock(x.at)}</Mono></span>,
                event: <Mono>{x.event}</Mono>,
                url: <span className={o.muted} title={x.url}><span aria-hidden="true">{shortEndpoint(x.url)}</span><span className={o.sr}>{x.url}</span></span>,
                response: <><span className={tryOk(x) ? o.stOk : o.stBreak}>{tryResult(x)}</span>{x.nextAt ? <span className={w.sub}>again {clock(x.nextAt).slice(0, 5)}</span> : null}</>,
                attempt: x.attempt,
              },
            }))} />
        </div>)}
    </section>
  );
}

export default async function DevelopersPage() {
  const { ctx, shell } = await merchantMember();
  const manage = managesApiKeys(ctx);
  // B286: a Viewer of the sample company (every public-demo visitor) sees the fixed example of mockup 07, read only,
  // its times counted back from the sample's own "Data as of" so they agree with the top bar
  const sample = !manage && shell.dataMode === "sample_company" ? sampleDevelopers(Date.parse(dataAsOf(shell.entities) ?? "") || Date.now()) : null;
  const [keys, hooks]: [ApiKeyRow[], Webhooks | null] = manage ? await Promise.all([listApiKeys(ctx), webhooksView(ctx)])
    : sample ? [sample.keys.map((k) => ({ ...k, replaced: false, status: "active" as const })), { endpoints: sample.endpoints, tries: sample.tries, triesTotal: sample.tries.length, waiting: 0 }] : [[], null];
  const working = keys.filter((k) => k.status === "active" || k.status === "stopping").length;
  return (
    <>
      <p className={o.crumb}>Setup / Developers</p>
      <FlashMessage flashKey={FLASH} />
      <div className={w.head}>
        <h1 className={s.title}>Developers <span className={m.titleCount}>API v1 · read-only scopes</span></h1>
        {/* mockup 07-developers: the two links at the top right */}
        <p className={d.headLinks}>
          <a className={`${s.button} ${s.buttonSecondary} ${d.headLink}`} href="/api/control/v1/openapi.json" data-testid="openapi-link">OpenAPI spec ↗</a>
          <a className={`${s.button} ${s.buttonSecondary} ${d.headLink}`} href="/control/merchant/developers/api" data-testid="api-docs-link">API docs ↗</a>
        </p>
      </div>
      {manage || sample ? <DeveloperTabs current="keys" keys={working} hooks={hooks?.endpoints.length ?? 0} /> : null}
      {sample ? <p className={s.row} data-testid="developers-sample-label"><DataChip label={shell.label} /><span className={s.small}>Example keys and webhooks of the fictional sample company. They are not real: no key here can read data, nothing is sent to these addresses, and the demo cannot create or change them.</span></p> : null}
      {!manage && !sample ? <p className={s.small} data-testid="api-keys-note">An Admin with access to every entity manages API keys.</p> : (
        <ApiKeysCard working={working} total={keys.length}
          exportCsv={sample ? null : <a className={`${o.btn} ${d.headEnd}`} href="/api/control/merchant/exports/api-keys" download data-testid="export-api-keys-csv">Export CSV</a>} createForm={sample ? null : <CreateApiKeyForm />}
          table={<StaticTable columns={sample ? SAMPLE_COLUMNS : COLUMNS} rows={keys.map((k) => row(k, !!sample))} label="API keys" filterLabel="Search keys" columnsKey={`clearline:developers-keys:columns:${ctx.orgId}:${ctx.userId}`} />} />
      )}
      {hooks ? <div className={d.hooks} id="webhooks"><Endpoints hooks={hooks} orgId={ctx.orgId} userId={ctx.userId} readOnly={!!sample} /><Deliveries hooks={hooks} orgId={ctx.orgId} userId={ctx.userId} readOnly={!!sample} /></div> : null}
      <div className={w.cards}>
        <section className={o.card} aria-labelledby="ro-h">
          <h2 className={o.hd} id="ro-h">Read-only by design</h2>
          <p className={w.note}>Every scope only reads. No API key can move funds, approve a match or change your books. Clearline stores a fingerprint (SHA-256) of each key, so a lost key cannot be shown again: rotate it instead.</p>
        </section>
        <section className={o.card} aria-labelledby="next-h">
          <h2 className={o.hd} id="next-h">Endpoints <a className={o.r} href="/control/merchant/developers/api">Full reference</a></h2>
          <p className={w.note}><Mono>GET /api/control/v1/transfers</Mono><br />On-chain transfers, newest first, 200 a page at most. Scope transfers:read. Send the key as <Mono>Authorization: Bearer cl_…</Mono>. Limit: 600 requests in 10 minutes for each key.</p>
          <p className={w.note}><Mono>GET /api/control/v1/matches</Mono><br />The current decision for each invoice, with its confidence, the reason and the facts behind it (<Mono>reason_facts</Mono>). Scope matches:read.</p>
          <p className={w.note}><Mono>GET /api/control/v1/exceptions</Mono><br />Exceptions with status, amount, age target and suggested resolution. Scope exceptions:read.</p>
          <p className={w.note}><Mono>GET /api/control/v1/invoices</Mono><br />Invoices, newest first, with status, customer, due date and what is still open. Scope invoices:read.</p>
          <p className={w.note}><Mono>GET /api/control/v1/wallets</Mono><br />The wallets you listed, with the last block read and how far behind each is. Scope wallets:read.</p>
        </section>
      </div>
    </>
  );
}
