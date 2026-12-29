import { Arrow, PageHead, Rows } from "@/components/V3Page";
import Link from "next/link";
import { APP_LINKS } from "@/lib/site";
import { pageMeta } from "@/lib/meta";

export const metadata = pageMeta(
  "Developers",
  "Clearline's read-only API: transfers, matches and exceptions with a scoped key, and a signed webhook when a payment is matched. No endpoint moves funds, approves a match or changes the books.",
  "/developers",
);

/*
 * Kept in step with the app on branch v1/integrated: src/lib/clearline/api-v1/openapi.ts (paths, fields, errors),
 * src/lib/clearline/api-v1/webhooks.ts (events, signature header, retries) and docs/PROGRESS.md M5 ("Left").
 * Sample values are for the fictional company Kestrelbay, as on the homepage.
 */
const BASE = APP_LINKS.apiBase;

const request = `BASE=${BASE}
KEY=cl_live_…   # from Developers in your workspace

curl "$BASE/matches?status=matched_with_difference&limit=50" \\
  -H "Authorization: Bearer $KEY"`;

const response = `{
  "data": [
    {
      "id": "inv_…",
      "invoice_id": "INV-2041",
      "status": "matched_with_difference",
      "confidence": "medium",
      "reason": "Fee deducted; same sender; after invoice",
      "currency": "USDT",
      "credited_amount": "2487.60",
      "transfer_ids": ["tron:…:0"],
      "settled": false,
      "decided_at": "2026-11-28T09:14:02Z",
      …
    }
  ],
  "next_cursor": null
}
// sample data, fictional company (Kestrelbay)`;

const webhook = `POST https://ops.example.com/hooks/clearline
Clearline-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">

{
  "id": "evt_…",
  "type": "payment.matched",
  "created_at": "2026-11-28T09:14:03Z",
  "data": {
    "id": "inv_…",
    "entity_id": "ent_…",
    "status": "matched_with_difference",
    "url": "/api/control/v1/matches"
  }
}`;

const ENDPOINTS: [string, string, string, string][] = [
  ["GET", "/transfers", "transfers:read", "On-chain transfers Clearline has read, newest first. Filter by network. A payment provider's own claims are never listed as transfers."],
  ["GET", "/matches", "matches:read", "The current decision for each invoice: status, confidence, reason and the facts behind it. Filter by status or entity_id."],
  ["GET", "/exceptions", "exceptions:read", "Exceptions, oldest first, closed ones included, each with an owner role, a next step and a due time. Notes and people's names are not returned."],
  ["GET", "/openapi.json", "none", "The OpenAPI 3.1 description of everything above. Public: it holds no customer data."],
];

const RULES: [string, string][] = [
  ["Keys and scopes", "An Admin with access to every entity creates keys in Developers inside the workspace. Each key has only the read scopes it needs. Rotating makes a new key and keeps the old one working for 24 hours; revoking stops it at once."],
  ["Paging", "limit from 1 to 200 (default 50). Pass next_cursor back as cursor; it is null on the last page."],
  ["Errors", "400 a parameter is not valid, 401 no key or one that is unknown, expired or revoked, 403 the key lacks the scope, 429 too many requests (see Retry-After). The body is { \"error\": { \"code\", \"message\" } }."],
  ["Confidence", "A stated rule, not a probability: high is matched with no difference, medium is matched with a difference inside your policy, low means a person decides."],
];

const HOOKS: [string, string][] = [
  ["Events", "payment.matched when a run matches a payment to its invoice; exception.created when a run finds something that needs a person."],
  ["Signed", "Clearline-Signature carries the time and an HMAC-SHA256 of the time and the raw body, with your endpoint's secret. Check it on the exact bytes, before parsing."],
  ["Nothing to leak", "The body carries ids and a status, never an amount, an address, a name or a note. Read the record from /v1 with your own key."],
  ["Retries", "Only a 2xx answer counts; a redirect is a failure. Seven attempts in just under 24 hours (after 1 min, 5 min, 30 min, 2 h, 6 h and 15 h). The endpoint must be public https on port 443."],
];

const NOT_BUILT: [string, string][] = [
  ["sync.completed", "Not sent yet."],
  ["Events for a match a person makes by hand", "Only matches made by a reconciliation run send payment.matched today."],
  ["Send again", "A failed delivery cannot be resent by hand yet."],
  ["Writes", "There are none, on purpose: the API reads. Approving, rejecting and posting happen in the workspace, by people."],
];

function Code({ title, label, children }: { title: string; label: string; children: string }) {
  return (
    <div className="p3-code">
      <div className="p3-code-bar">{title}</div>
      <pre tabIndex={0} aria-label={label}>{children}</pre>
    </div>
  );
}

export default function Developers() {
  return (
    <main id="main" className="v3-page v3-dark">
      <PageHead eyebrow="Developers" title={<>An API your finance team <em>will trust.</em></>}
        actions={<>
          <a className="v3-btn v3-btn-amber" href={APP_LINKS.openapi} data-cta="main">Read the OpenAPI description <Arrow /></a>
          <a className="v3-btn v3-btn-ghost" href={APP_LINKS.demo}>Try the live demo</a>
        </>}>
        <p>Read transfers, matches and exceptions with a scoped key. Get a signed webhook the moment a payment is matched.</p>
        <p>No endpoint moves funds, approves a match or changes the books.</p>
      </PageHead>

      <section className="p3-section" aria-labelledby="quickstart">
        <div className="v3-wrap">
          <p className="v3-eyebrow">Quickstart</p>
          <h2 id="quickstart" className="v3-serif" style={{ marginTop: 18 }}>One request, <em>with its reason.</em></h2>
          <p className="p3-sub">Every endpoint is a GET under <code className="p3-inline">{BASE}</code> with <code className="p3-inline">Authorization: Bearer</code> and your key.</p>
          <div className="p3-code-grid">
            <Code title="request.sh" label="Example request">{request}</Code>
            <Code title="response.json" label="Example response, sample data">{response}</Code>
          </div>
        </div>
      </section>

      <section className="p3-section" aria-labelledby="endpoints">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Endpoints</p>
            <h2 id="endpoints" className="v3-serif" style={{ marginTop: 18 }}>Three reads</h2>
            <p className="p3-sub">The full contract is the <a className="p3-link" href={APP_LINKS.openapi}>OpenAPI 3.1 description</a>.</p>
          </div>
          <ol className="p3-rows">
            {ENDPOINTS.map(([m, p, scope, d]) => (
              <li className="p3-row p3-ep" key={p}>
                <span className="p3-n" aria-hidden="true">{m}</span>
                <div><h3><code>{p}</code> <span className="p3-scope">scope: {scope}</span></h3><p>{d}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="p3-section" aria-labelledby="rules">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Keys, paging, errors</p>
            <h2 id="rules" className="v3-serif" style={{ marginTop: 18 }}>How it behaves</h2>
          </div>
          <Rows rows={RULES} />
        </div>
      </section>

      <section className="p3-section" aria-labelledby="webhooks">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Webhooks</p>
            <h2 id="webhooks" className="v3-serif" style={{ marginTop: 18 }}>Signed, <em>and quiet.</em></h2>
            <p className="p3-sub">Add an endpoint and choose its events in Developers inside the workspace.</p>
            <div style={{ marginTop: 32 }}><Code title="webhook" label="Example webhook delivery">{webhook}</Code></div>
          </div>
          <Rows rows={HOOKS} />
        </div>
      </section>

      <section className="p3-section" aria-labelledby="not-built">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Gaps</p>
            <h2 id="not-built" className="v3-serif" style={{ marginTop: 18 }}>Not built yet</h2>
            <p className="p3-sub">Building something that needs one of these? <Link className="p3-link" href="/contact">Tell us what you need.</Link></p>
          </div>
          <Rows rows={NOT_BUILT} gap />
        </div>
      </section>
    </main>
  );
}
