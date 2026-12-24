import type { Metadata } from "next";
import { merchantMember } from "@/server/merchant-page";
import { LIMITS } from "@/server/rate-limit";
import { apiEndpoints, WEBHOOK_DOC, webhookEventDocs, type DocEndpoint } from "@/lib/clearline/api-v1/docs";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import d from "@/components/merchant/developers.module.css";
import { Mono } from "@/components/ui";

export const metadata: Metadata = { title: "API docs" };

/**
 * v4 M5 (mockup 07-developers, "API docs ↗"): the API reference, for every member (it holds no company data, only what
 * the endpoints accept and return). Everything on it comes from the OpenAPI description and the sender's constants (B120).
 */
function Table({ label, head, rows }: { label: string; head: [string, string, string]; rows: [string, string, string][] }) {
  return (
    <div className={o.scroll} role="region" aria-label={label} tabIndex={0}>
      <table className={`${o.table} ${d.docTable}`}>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map(([a, b, c]) => <tr key={a}><th scope="row"><Mono>{a}</Mono></th><td>{b}</td><td>{c}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Endpoint({ e }: { e: DocEndpoint }) {
  return (
    <section className={`${o.card} ${d.docCard}`} aria-labelledby={`${e.id}-h`} data-testid="api-doc-endpoint">
      <h2 className={o.hd} id={`${e.id}-h`}><span className={d.scopeChip}>{e.method}</span><Mono>{e.url}</Mono>{e.scope ? <span className={o.r}>Scope <Mono>{e.scope}</Mono></span> : null}</h2>
      <p className={w.note}><strong>{e.summary}.</strong> {e.description}</p>
      <h3 className={d.docH3}>Example</h3>
      <pre className={d.pre} tabIndex={0} aria-label={`Example request for ${e.url}`}><code>{e.curl}</code></pre>
      {e.params.length ? <><h3 className={d.docH3}>Parameters</h3><Table label={`Parameters of ${e.url}`} head={["Name", "Type", "About"]} rows={e.params.map((p) => [p.name, p.type, p.description])} /></> : null}
      {e.item ? <><h3 className={d.docH3}>{e.path.includes("{") ? <>The response ({e.item})</> : <>Each item in <Mono>data</Mono> ({e.item})</>}</h3><Table label={`Fields of ${e.item} (${e.url})`} head={["Field", "Type", "About"]} rows={e.fields.map((f) => [f.name, f.type, f.description])} /></> : null}
      <h3 className={d.docH3}>Errors</h3>
      <Table label={`Errors of ${e.url}`} head={["Status", "When", "Body"]} rows={e.errors.map((x) => [x.status, x.description, "{ error: { code, message } }"])} />
    </section>
  );
}

export default async function ApiDocsPage() {
  await merchantMember();
  const limit = LIMITS.api_key_use;
  return (
    <>
      <p className={o.crumb}>Setup / <a href="/control/merchant/developers">Developers</a></p>
      <div className={w.head}>
        <h1 className={s.title}>API docs <span className={m.titleCount}>API v1 · read-only scopes</span></h1>
        <p className={d.headLinks}><a className={`${s.button} ${s.buttonSecondary} ${d.headLink}`} href="/api/control/v1/openapi.json" data-testid="openapi-link">OpenAPI spec ↗</a></p>
      </div>
      <div className={w.cards}>
        <section className={o.card} aria-labelledby="auth-h">
          <h2 className={o.hd} id="auth-h">Keys and limits</h2>
          <p className={w.note}>Send an API key as <Mono>Authorization: Bearer cl_live_…</Mono> (or <Mono>cl_test_…</Mono>). An Admin creates keys on Developers; a key is shown once. Each endpoint needs its own scope. Every scope only reads: no request moves funds, approves a match or changes your books.</p>
          <p className={w.note}>At most {limit.max} requests in {limit.windowSeconds / 60} minutes for each key; after that the answer is 429 with <Mono>Retry-After</Mono> in seconds. Lists come newest or oldest first as stated, at most 200 a page: pass <Mono>next_cursor</Mono> as <Mono>cursor</Mono> for the next page.</p>
        </section>
        <section className={o.card} aria-labelledby="hooks-h">
          <h2 className={o.hd} id="hooks-h">Webhooks</h2>
          <p className={w.note}>Signed with HMAC-SHA256 in the <Mono>{WEBHOOK_DOC.header}</Mono> header: <Mono>t=&lt;unix seconds&gt;,v1=&lt;hex HMAC of &quot;t.raw body&quot;&gt;</Mono>. Only a 2xx answer counts. {WEBHOOK_DOC.retries}. The body carries ids and a status only (no amount, address or name): read the record from the API with your own key.</p>
          <ul className={`${w.note} ${d.events}`} data-testid="api-doc-events">
            {webhookEventDocs().map((e) => <li key={e.name}><Mono>{e.name}</Mono>: {e.description}</li>)}
          </ul>
        </section>
      </div>
      {apiEndpoints().map((e) => <Endpoint key={e.id} e={e} />)}
    </>
  );
}
