import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { contrast, themeVars } from "@/lib/clearline/merchant/theme";
import { can, ROLE_LABELS } from "@/server/authz";
import { merchantSettings } from "@/server/provider";
import { merchantMember } from "@/server/merchant-page";
import { uploadsOverview } from "@/server/upload-ui";
import { RetentionForm } from "@/components/merchant/upload-review-forms";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import x from "@/components/control/screens.module.css";
import { GrantForm, PolicyForm } from "@/components/merchant/forms";
import { Chip, Empty, fiat, whenIn } from "@/components/merchant/ui";
import { UsageMeters } from "@/components/self-serve/Workspace";
import { selfServeWorkspace, supportContact } from "@/server/self-serve/workspace";
import { longDate } from "@/lib/clearline/self-serve/limits";
import { connectorPanel } from "@/server/provider-api";
import { ConnectConnector, PullNow, ReplaceConnectorCredentials, SaveConnectorMapping } from "@/components/merchant/provider-connector-forms";

export const metadata: Metadata = { title: "Settings" };

export default async function MerchantSettingsPage() {
  const { ctx, shell } = await merchantMember();
  const th = shell.theme;
  const v = await merchantSettings(ctx);
  const up = await uploadsOverview(ctx);
  const isAdmin = can(ctx.role, "manage_policy");
  const prop = v.proposal?.policyDefaults ?? null;
  // v1/self-serve part B: a self-serve workspace's limits and usage (null for every other organisation: nothing shown)
  const ws = await selfServeWorkspace(ctx);
  // feat/bvnk: the BVNK connector (shown only while the provider API is on: CLEARLINE_PROVIDER_API=1)
  const bvnk = await connectorPanel(ctx, "bvnk");
  // the latest day anywhere (UTC+14): the server refuses only days that have not started anywhere yet
  const today = new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
  return (
    <>
      <div className={x.head}>
        <div className={x.headText}>
          <h1 className={s.title}>Settings</h1>
          <p>Matching policy per entity and what your provider may see. Only your organisation&rsquo;s Admin changes them; you are {ROLE_LABELS[ctx.role]}.</p>
        </div>
      </div>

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

      {bvnk.enabled ? (
        <section className={x.section} aria-labelledby="bvnk" data-testid="connector-bvnk">
          <div className={x.sectionHead}>
            <h2 id="bvnk">BVNK connection</h2>
            <p>Import BVNK transactions without a file: Pull now reads a date range from BVNK&rsquo;s API into an upload you review and confirm, like a CSV. A transaction already imported, by CSV or an earlier pull, is not added twice. Clearline only reads; it never moves money.</p>
          </div>
          {!bvnk.kmsConfigured ? <p className={x.note} role="status">This server has no encryption key for provider credentials (CLEARLINE_KMS_KEYS), so BVNK cannot be connected yet.</p> : null}
          {!bvnk.templateSaved ? (
            <div className={x.card}>
              <p>First, Finance or Payment Operations saves the BVNK mapping (which BVNK field fills which Clearline field). It can be corrected later as a new version on the Uploads page.</p>
              {can(ctx.role, "merchant_upload") ? <SaveConnectorMapping connector="bvnk" label="BVNK" /> : <p className={x.note}>Finance or Payment Operations does this.</p>}
            </div>
          ) : <p className={x.note}>BVNK mapping: version <span className={x.mono}>{bvnk.templateVersion}</span>.</p>}
          {bvnk.connections.map((c) => (
            <article className={x.card} key={c.id} aria-labelledby={`bvnk-${c.id}`}>
              <div className={x.cardHead}>
                <h3 id={`bvnk-${c.id}`}>{c.name} <span className={x.mono}>{c.entityId}</span></h3>
                {c.status === "active" ? <Chip tone="info">Connected</Chip> : <Chip>Disabled</Chip>}
              </div>
              <dl className={x.kv}>
                <dt>Last sync</dt><dd data-testid="bvnk-last-sync">{c.lastPull ? <>{c.lastPull.status === "failed" ? <Chip tone="warn">Failed</Chip> : <Chip tone="info">{c.lastPull.status === "unchanged" ? "Nothing new" : "Succeeded"}</Chip>} {c.lastPull.finishedAt ?? c.lastPull.startedAt}</> : "Never"}</dd>
                <dt>Last successful sync</dt><dd>{c.lastSuccess ?? "None yet"}</dd>
                <dt>Credentials</dt><dd>{c.credentials?.set ? `Stored encrypted${c.credentials.setAt ? `, set ${c.credentials.setAt}` : ""}` : "Not set"}</dd>
                <dt>Webhook</dt><dd>{c.credentials?.webhookSecretSet ? <>On. In BVNK, send transaction events to <span className={x.mono}>{c.webhookPath}</span> on this site.</> : "Off (no webhook public key)."}</dd>
              </dl>
              {c.status === "active" && can(ctx.role, "merchant_upload") ? <PullNow connectionId={c.id} today={today} /> : null}
              <div className={s.tableWrap}>
                <table className={s.table} data-testid="bvnk-sync-log">
                  <caption>Sync log (last 20 pulls)</caption>
                  <thead><tr><th>Started</th><th>Range</th><th>Status</th><th className={s.num}>Records</th><th className={s.num}>Webhook events</th><th>Upload</th><th>Error</th></tr></thead>
                  <tbody>
                    {c.pulls.length === 0 ? <tr><td colSpan={7}>No pulls yet.</td></tr> : c.pulls.map((p) => (
                      <tr key={p.id}>
                        <td className={x.mono}>{p.startedAt}</td>
                        <td>{p.rangeFrom && p.rangeTo ? `${p.rangeFrom} to ${p.rangeTo}` : "—"}</td>
                        <td>{p.status}</td>
                        <td className={s.num}>{p.records}</td>
                        <td className={s.num}>{p.eventsConsumed}</td>
                        <td>{p.uploadId ? <Link href={`/control/merchant/uploads/${p.uploadId}`}>Review</Link> : "—"}</td>
                        <td>{[p.errorMessage, p.skippedRecords ? `${p.skippedRecords} record(s) left out: not money into this merchant (payouts, fees or conversions).` : null, p.unreadableEvents ? `${p.unreadableEvents} webhook event(s) could not be opened; the API pull of their dates still reads them.` : null].filter(Boolean).join(" ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {isAdmin && c.status === "active" ? <details><summary>Replace credentials</summary><ReplaceConnectorCredentials connectionId={c.id} label="BVNK" /></details> : null}
            </article>
          ))}
          {bvnk.templateSaved && bvnk.kmsConfigured && can(ctx.role, "manage_provider_api") ? (
            <details className={x.card}>
              <summary>Connect BVNK{bvnk.connections.length ? " for another entity" : ""}</summary>
              <ConnectConnector connector="bvnk" label="BVNK" entities={v.policies.map((p) => ({ id: p.entityId, name: p.name }))} />
            </details>
          ) : null}
        </section>
      ) : null}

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

      <div className={x.grid2}>
        <section className={x.section} aria-labelledby="retention">
          <div className={x.sectionHead}><h2 id="retention">Uploads and retention</h2></div>
          <div className={x.card}>
            <p data-testid="retention-days">Uploaded files, and the data derived only from them, are deleted after <strong>{up.retentionDays} days</strong>. Each upload shows its delete-after date on the <Link href="/control/merchant/uploads">Uploads</Link> page.</p>
            {can(ctx.role, "manage_retention") ? <RetentionForm days={up.retentionDays} /> : <p className={x.note}>Your Admin decides this.</p>}
          </div>
        </section>

        <section className={x.section} aria-labelledby="access">
          <div className={x.sectionHead}><h2 id="access">Provider access</h2></div>
          {!v.hasProvider ? <p className={x.note}>This organisation is not served by a provider.</p> : (
            <div className={x.card}>
              <p data-testid="grant-scope">{v.grantScope === "full" ? <><Chip tone="info">Full access</Chip> Your provider can read this merchant&rsquo;s payments, exceptions and evidence (read-only).</> : <><Chip>Aggregates only</Chip> Your provider sees totals (payments, auto-match rate, exceptions, last ingestion), never your records.</>}</p>
              {can(ctx.role, "manage_members") ? <GrantForm scope={v.grantScope} /> : <p className={x.note}>Your Admin decides this.</p>}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
