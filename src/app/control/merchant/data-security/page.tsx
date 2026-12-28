import type { Metadata } from "next";
import { merchantMember } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import { NOT_BUILT_YET, securityStatus } from "@/lib/clearline/security-status";
import { CONTROLS_BUILT, DATA_HANDLED, READ_ONLY_FACTS, SOC2_STATUS } from "@/lib/clearline/data-handling";
import { xeroPostingEnabled } from "@/server/ledger-connect";
import { kmsFromEnv } from "@/server/crypto/kms";
import { signingKey } from "@/server/integrity/signing";
import { uploadsOverview } from "@/server/upload-ui";
import { signInMethods } from "@/server/auth-methods";
import { signInLines } from "@/lib/clearline/sign-in-facts";

export const metadata: Metadata = { title: "How Clearline handles your data" };

/**
 * v4 brief §9 (B247): the workspace Security page every member can read: read-only design, the data Clearline holds,
 * encryption as this server has it configured right now (the Admin page's own lines, never assumed) and the honest
 * SOC 2 position. Reads nothing of the tenant beyond its retention period; writes nothing.
 */
export default async function DataSecurityPage() {
  const { ctx } = await merchantMember();
  const up = await uploadsOverview(ctx);
  // the audit chain check is an export role's (Admin page, Evidence); here it is left to those pages
  const lines = securityStatus({ xeroPosting: xeroPostingEnabled(), fieldEncryption: kmsFromEnv() !== null, uploadEncryption: !!process.env.CLEARLINE_UPLOAD_KEY,
    signingKeyId: signingKey()?.keyId ?? null, auditChain: null, retentionDays: up.retentionDays }).filter((l) => l.id !== "audit-chain");
  const signIn = signInLines(signInMethods());
  return (
    <>
      <div className={x.head}>
        <div className={x.headText}>
          <h1 className={s.title}>How Clearline handles your data</h1>
          <p>Read-only by design. What Clearline holds, how it is protected on this server, and what is not built yet.</p>
        </div>
      </div>

      <section className={x.section} aria-labelledby="ro-h" data-testid="data-read-only">
        <div className={x.sectionHead}><h2 id="ro-h">Read-only design</h2></div>
        <div className={x.card}><ul>{READ_ONLY_FACTS.map((f) => <li key={f}>{f}</li>)}</ul></div>
      </section>

      <section className={x.section} aria-labelledby="data-h">
        <div className={x.sectionHead}><h2 id="data-h">Data Clearline holds</h2><p>Only what matching and the audit trail need.</p></div>
        <div className={x.card}>
          <dl className={x.kv} data-testid="data-handled">
            {DATA_HANDLED.map((d) => [<dt key={`t-${d.what}`}>{d.what}</dt>, <dd key={`d-${d.what}`}>{d.why}. Seen in {d.where}.</dd>])}
          </dl>
        </div>
      </section>

      <section className={x.section} aria-labelledby="enc-h" data-testid="data-encryption">
        <div className={x.sectionHead}><h2 id="enc-h">Encryption and controls on this server</h2><p>Read from this server&rsquo;s configuration now, not a promise.</p></div>
        <div className={x.card}>
          <ul>{lines.map((l) => <li key={l.id} data-state={l.state}><strong>{l.label}:</strong> {l.state === "attention" ? <strong>Check. </strong> : null}{l.detail}</li>)}</ul>
        </div>
      </section>

      <section className={x.section} aria-labelledby="signin-h" data-testid="data-sign-in">
        <div className={x.sectionHead}><h2 id="signin-h">How people sign in</h2><p>Read from this server&rsquo;s configuration now. Roles come from the membership, whichever way someone signs in.</p></div>
        <div className={x.card}>
          <ul>{signIn.map((l) => <li key={l.id} data-state={l.state}><strong>{l.label}:</strong> {l.detail}</li>)}</ul>
        </div>
      </section>

      <section className={x.section} aria-labelledby="soc-h" data-testid="data-soc2">
        <div className={x.sectionHead}><h2 id="soc-h">SOC 2</h2></div>
        <div className={x.card}>
          <p><strong>{SOC2_STATUS}</strong></p>
          <p className={x.note}>Already built, and what an audit would look at:</p>
          <ul>{CONTROLS_BUILT.map((c) => <li key={c}>{c}</li>)}</ul>
          <p className={x.note}>Not built yet:</p>
          <ul data-testid="data-not-built">{NOT_BUILT_YET.map((n) => <li key={n} className={x.note}>{n}</li>)}</ul>
        </div>
      </section>

      <p className={x.note} data-testid="data-own-security">Your own sign-in (second factor, passkeys, sessions): <a href="/control/security">Security</a>.</p>
    </>
  );
}
