import type { Metadata } from "next";
import { can } from "@/server/authz";
import { merchantMember } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { EntityMonthForm, pickEntityMonth } from "@/components/merchant/EntityMonth";
import { DEMO_LABEL, Empty, one } from "@/components/merchant/ui";
import { EvidenceBadge, Mono, StatusBadge } from "@/components/ui";
import { integrityStatus } from "@/server/integrity/status";
import g from "@/components/merchant/screens-g2.module.css";

export const metadata: Metadata = { title: "Evidence packs" };

export default async function EvidencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const pick = pickEntityMonth(shell.entities, one(sp.entity), one(sp.month));
  const integ = can(ctx.role, "merchant_export") && pick ? await integrityStatus(ctx) : null;
  return (
    <>
      <h1 className={s.title}>Evidence packs</h1>
      <p className={s.lede}>A pack holds the chain proof, the provider&rsquo;s record, the bank line, every approval and the audit trail: what an auditor or a customer needs to follow a payment from the chain to the books. Per-payment packs are on each payment&rsquo;s page.</p>
      {!can(ctx.role, "merchant_export") ? <p className={s.small} data-testid="export-not-allowed">Evidence packs are downloaded by Finance, an Approver or an Admin.</p> : !pick ? <Empty>No entities are set up yet.</Empty> : (
        <>
          <EntityMonthForm action="/control/merchant/evidence" entities={shell.entities} entity={pick.entity} month={pick.month} label="Choose entity and month" />
          <section className={s.section} aria-labelledby="month-pack">
            <h2 className={s.h2} id="month-pack">Month pack: {pick.entity.id}, {pick.month}</h2>
            <p className={s.small}>Every payment of {pick.entity.name} whose transfer falls in {pick.month} (merchant day, {pick.entity.timezone}). Each download is recorded in the audit history with its SHA-256. {shell.dataMode === "sample" ? <>Files are marked &ldquo;{DEMO_LABEL}&rdquo;; </> : shell.dataMode === "sample_company" ? <>Files are marked &ldquo;{shell.label}&rdquo; and are never signed; </> : null}CSV cells that a spreadsheet could run as a formula are escaped.</p>
            <ul className={`${m.downloads} ${g.downloadList}`}>
              {(["pdf", "csv", "json"] as const).map((f) => (
                <li key={f}><a href={`/api/control/merchant/evidence?entity=${encodeURIComponent(pick.entity.id)}&month=${pick.month}&format=${f}`} download>Download {f === "pdf" ? "PDF summary" : f.toUpperCase()}</a> <span className={s.small}><Mono>{pick.entity.id}</Mono> · <Mono>{pick.month}</Mono> · {f === "pdf" ? "for reading" : f === "csv" ? "for a spreadsheet" : "for a program"}</span></li>
              ))}
              <li><a href={`/api/control/merchant/evidence?entity=${encodeURIComponent(pick.entity.id)}&month=${pick.month}&format=signed`} download data-testid="signed-month-pack">Download signed pack (ZIP)</a> <span className={s.small}>all three, with an inclusion proof for every record and a Clearline signature; check it on <a href="/control/verify">Verify a pack</a></span></li>
            </ul>
          </section>
          {integ ? <section className={s.section} aria-labelledby="integrity">
            <h2 className={s.h2} id="integrity">Tamper-evident records</h2>
            <p className={s.small}>Every audit event is chained to the one before it by its SHA-256, and every day&rsquo;s events and imported files are sealed in a signed daily root. An edited, removed or back-dated record breaks the check.</p>
            <p data-testid="audit-chain-status">{integ.chain.ok
              ? <><StatusBadge kind="matched" label="Audit chain intact" wrap /> <span className={s.small}>{integ.chain.entries} events checked{integ.chain.erased ? `, ${integ.chain.erased} removed on purpose (retention or erasure) with their links kept` : ""}.</span></>
              : <><StatusBadge kind="exception" label="Audit chain broken" wrap /> <span className={s.small}>At event {integ.chain.firstBreak}: {integ.chain.reason}.</span></>}</p>
            {integ.keyId ? <p className={s.small}>Signing key <Mono>{integ.keyId}</Mono>.</p> : <p className={s.small} data-testid="unsigned-note">No signing key is configured: daily roots and packs are marked UNSIGNED.</p>}
            {integ.roots.length === 0 ? <p className={s.small}>No daily root yet. One is sealed after each day ends, and whenever a pack or proof is made.</p> : (
              <ul className={g.stack} style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {integ.roots.map((r) => <li key={`${r.day}-${r.root}-${r.keyId}`} className={s.small}><strong>{r.day}</strong> · {r.leafCount} records · root <Mono title={r.root}>{r.root.slice(0, 16)}…</Mono> · {r.signed ? "signed" : "UNSIGNED"} · {r.computedBy === "job" ? "sealed after the day" : "so far that day"}</li>)}
              </ul>
            )}
          </section> : null}
          <section className={s.section} aria-labelledby="levels">
            <h2 className={s.h2} id="levels">How bank evidence is labelled</h2>
            <p className={s.small}>The labels Clearline uses for a payment&rsquo;s bank evidence. An imported bank statement is not bank-authenticated.</p>
            <ul className={g.stack} style={{ listStyle: "none", padding: 0, margin: 0 }}>
              <li><EvidenceBadge level="none" wrap /></li>
              <li><EvidenceBadge level="imported" wrap /></li>
              <li><EvidenceBadge level="imported_two_person_confirmed" wrap /></li>
            </ul>
          </section>
        </>
      )}
    </>
  );
}
