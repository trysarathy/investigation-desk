import type { Metadata } from "next";
import type { ReactNode } from "react";
import { merchantMember } from "@/server/merchant-page";
import { listApiKeys, managesApiKeys, type ApiKeyRow } from "@/server/api-keys";
import { API_KEY_STATUS, maskedKey } from "@/lib/clearline/api-keys";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import d from "@/components/merchant/developers.module.css";
import { FlashMessage } from "@/components/control/forms";
import { ActionButton } from "@/components/onboarding/forms";
import { CreateApiKeyForm, RotateApiKey } from "@/components/merchant/ApiKeyForms";
import { StaticTable, type StaticColumn, type StaticRow } from "@/components/merchant/StaticTable";
import { Empty } from "@/components/merchant/ui";
import { Mono } from "@/components/ui";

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
const day = (iso: string) => iso.slice(0, 10), minute = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

function row(k: ApiKeyRow): StaticRow {
  const works = k.status === "active" || k.status === "stopping";
  const cells: Record<string, ReactNode> = {
    name: k.name,
    key: <Mono>{maskedKey(k.prefix, k.last4)}</Mono>,
    scopes: k.scopes.map((x) => <span key={x} className={d.scopeChip}>{x}</span>),
    status: <span className={k.status === "active" ? o.stOk : o.stN}>{API_KEY_STATUS[k.status]}</span>,
    created: <>{day(k.createdAt)}<span className={w.sub}>{k.createdBy}</span></>,
    used: k.lastUsedAt ? <Mono>{minute(k.lastUsedAt)}</Mono> : "Never",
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

export default async function DevelopersPage() {
  const { ctx } = await merchantMember();
  const manage = managesApiKeys(ctx);
  const keys = manage ? await listApiKeys(ctx) : [];
  const working = keys.filter((k) => k.status === "active" || k.status === "stopping").length;
  return (
    <>
      <p className={o.crumb}>Setup</p>
      <FlashMessage flashKey={FLASH} />
      <div className={w.head}>
        <h1 className={s.title}>Developers <span className={m.titleCount}>API v1 · read-only scopes</span></h1>
        {manage ? (
          <details className={w.add} data-testid="create-key">
            <summary className={s.button}>+ Create key</summary>
            <div className={w.addForm}><CreateApiKeyForm /></div>
          </details>
        ) : null}
      </div>
      {!manage ? <p className={s.small} data-testid="api-keys-note">An Admin with access to every entity manages API keys.</p> : (
        <section aria-labelledby="keys-h" className={d.keys}>
          <h2 className={s.h2} id="keys-h">API keys <span className={m.titleCount} data-testid="api-keys-count">{working}</span></h2>
          {keys.length === 0 ? <Empty>No API key yet. Create one to let another system read your Clearline data.</Empty>
            : <div role="region" aria-label="API keys table"><StaticTable columns={COLUMNS} rows={keys.map(row)} label="API keys" filterLabel="Search keys" /></div>}
        </section>
      )}
      <div className={w.cards}>
        <section className={o.card} aria-labelledby="ro-h">
          <h2 className={o.hd} id="ro-h">Read-only by design</h2>
          <p className={w.note}>Every scope only reads. No API key can move funds, approve a match or change your books. Clearline stores a fingerprint (SHA-256) of each key, so a lost key cannot be shown again: rotate it instead.</p>
        </section>
        <section className={o.card} aria-labelledby="next-h">
          <h2 className={o.hd} id="next-h">Endpoints <a className={o.r} href="/api/control/v1/openapi.json" data-testid="openapi-link">OpenAPI spec</a></h2>
          <p className={w.note}><Mono>GET /api/control/v1/transfers</Mono><br />On-chain transfers, newest first, 200 a page at most. Scope transfers:read. Send the key as <Mono>Authorization: Bearer cl_…</Mono>. Limit: 600 requests in 10 minutes for each key.</p>
          <p className={w.note}><Mono>GET /api/control/v1/matches</Mono><br />The current decision for each invoice, with its confidence and the reason. Scope matches:read.</p>
          <p className={w.note}><Mono>GET /api/control/v1/exceptions</Mono><br />Exceptions with status, amount, age target and suggested resolution. Scope exceptions:read.</p>
          <p className={w.note} data-testid="api-not-yet">Not available yet: signed webhooks.</p>
        </section>
      </div>
    </>
  );
}
