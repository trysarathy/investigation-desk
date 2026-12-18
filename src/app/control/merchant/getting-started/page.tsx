import type { Metadata } from "next";
import Link from "next/link";
import g from "@/components/merchant/screens-g2.module.css";
import { merchantMember } from "@/server/merchant-page";
import { selfServeOrgOf } from "@/server/self-signup/org";
import { mfaGraceOf } from "@/server/mfa-gate";
import s from "@/components/control/control.module.css";
import { gettingStartedFacts, gettingStartedSteps, type StepState } from "@/server/getting-started";

export const metadata: Metadata = { title: "How to get started" };

const STATE_LABEL: Record<StepState, string> = { done: "Done", next: "Next", todo: "To do", unknown: "Not visible to your role" };

/** What each checklist step asks, with the screen that does it. */
const HELP: Record<string, React.ReactNode> = {
  entity: <>In <Link href="/control/merchant/setup">Setup</Link>, add the legal entity whose payments you reconcile, with its base currency and time zone.</>,
  team: <>Clearline keeps preparing and approving apart: an Admin manages people but cannot upload or approve. On the <Link href="/control/merchant/admin">Admin page</Link>, invite one person as Finance (uploads and prepares) and a different person as Approver. This step is done when both have accepted their invitation.</>,
  mfa: <>On the <Link href="/control/security">Security page</Link>, add a passkey or an authenticator app. Admins and Approvers need it before they can work.</>,
  files: <>On <Link href="/control/merchant/uploads">Uploads</Link>, upload your orders or invoices first, then your provider&apos;s payment export. Check the mapping, validate, confirm, then bring each file into reconciliation.</>,
  run: <>On <Link href="/control/merchant/runs">Runs</Link>, press &ldquo;Run reconciliation&rdquo; for the entity. Each payment then shows what matched and why.</>,
  approve: <>Work through <Link href="/control/merchant/exceptions">Exceptions</Link>; an Approver decides each request on <Link href="/control/merchant/approvals">Approvals</Link>. Then export from <Link href="/control/merchant/accounting">Accounting export</Link> or <Link href="/control/merchant/month-end">Month-end</Link>.</>,
};

const SAMPLES = [
  { file: "kestrelbay-sample-provider-settlement-report.csv", label: "Provider settlement / payout report (CSV)", type: "Provider export" },
  { file: "kestrelbay-sample-bank-statement.csv", label: "Bank statement (CSV)", type: "Bank statement" },
  { file: "kestrelbay-sample-invoices-orders.csv", label: "Invoices / orders (CSV)", type: "Orders or invoices" },
];

/** The customer's own first-day guide: the steps a finance team follows, with links to each screen. */
export default async function GettingStartedPage() {
  const { ctx } = await merchantMember();
  // v1/self-serve: the person who created this organisation by self sign-up sees where to begin
  const own = ctx.role === "admin" ? await selfServeOrgOf(ctx) : null;
  const welcome = own && own.ownerUserId === ctx.userId ? own : null;
  const grace = mfaGraceOf(ctx);
  const checklist = gettingStartedSteps(await gettingStartedFacts(ctx), grace != null);
  const doneCount = checklist.filter((x) => x.state === "done").length;
  return (
    <>
      <h1 className={s.title}>How to get started</h1>
      <p className={s.lede}>Pilot: anonymised or sample files only until your data agreement is signed. Clearline is read-only: it never holds, sends or converts money.</p>
      {welcome ? (
        <section className={s.section} aria-labelledby="welcome" data-testid="self-serve-welcome">
          <h2 className={s.h2} id="welcome">Your organisation is ready</h2>
          <p>You are its Admin. Start by creating your first entity in <Link href="/control/merchant/setup">Setup</Link>: its base currency is filled in as {welcome.baseCurrency} and its time zone as {welcome.timezone}.</p>
          <p>{grace ? <>Set up two-factor sign-in on the <Link href="/control/security">Security page</Link>: a passkey (Face ID, Touch ID, Windows Hello or a security key) or an authenticator app. You can work without it until {grace.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: welcome.timezone })} ({welcome.timezone}).</> : <>Two-factor sign-in is set up for your account. You can manage it on the <Link href="/control/security">Security page</Link>.</>}</p>
          <p className={s.small}>You can also look around the sample company (fictional data) with the organisation switcher at the top of the page.</p>
        </section>
      ) : null}
      <section className={s.section} aria-labelledby="checklist" data-testid="start-checklist">
        <h2 className={s.h2} id="checklist">Your checklist</h2>
        <p className={s.small} data-testid="start-progress">{doneCount} of {checklist.length} steps done{doneCount === checklist.length ? ": your first reconciliation is complete." : "."}</p>
        <ol className={g.checklist}>
          {checklist.map((x) => (
            <li key={x.key} data-state={x.state} data-testid={`start-step-${x.key}`} aria-current={x.state === "next" ? "step" : undefined}>
              <span className={g.stepTitle}>{x.title}</span>
              <span className={`${s.tag} ${x.state === "done" ? s.tagVerified : ""}`}>{STATE_LABEL[x.state]}</span>
              <span className={g.stepWho}>{x.who}</span>
              <p className={g.stepHelp}>{HELP[x.key]}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className={s.section} aria-labelledby="steps">
        <h2 className={s.h2} id="steps">How each step works</h2>
        <ol className={g.steps}>
          <li><strong>Sign in</strong> {welcome ? "with the address you signed up with." : "with the link your administrator sent you, and choose a password."}</li>
          <li><strong>Set up two-factor sign-in.</strong> Admins and Approvers must add a passkey or an authenticator app (Security page) before they can work.</li>
          <li><strong>Create your entity</strong> (Admin): <Link href="/control/merchant/setup">Setup</Link> → entity name, base currency, time zone, tolerance and provider. There is no wallet list to fill in: the receiving addresses come in with your provider report (each order&rsquo;s deposit address). To try the sample files, create the entity with ID <code>ENT-SG-SYN</code> in SGD.</li>
          <li><strong>Upload your files</strong> (Finance): <Link href="/control/merchant/uploads">Uploads</Link> → choose the entity and the file type, upload, check the column mapping, validate, and confirm. A bank statement needs a second person to confirm it.</li>
          <li><strong>Run reconciliation</strong>: <Link href="/control/merchant/runs">Runs</Link> → &ldquo;Run reconciliation&rdquo; for the entity.</li>
          <li><strong>Review exceptions</strong>: <Link href="/control/merchant/exceptions">Exceptions</Link> → each one has an owner, a reason and a next step. Assign it, add a note, or prepare a write-off.</li>
          <li><strong>Approve</strong> (Approver, a different person from the one who prepared it): <Link href="/control/merchant/approvals">Approvals</Link>.</li>
          <li><strong>Export</strong>: <Link href="/control/merchant/accounting">Accounting export</Link> (journal file preview), <Link href="/control/merchant/month-end">Month-end</Link> pack, and <Link href="/control/merchant/evidence">Evidence packs</Link>.</li>
        </ol>
        <p className={s.small}>A payment is matched only when the chain transfer, the provider record and your order agree by reference, with exact amounts after typed differences. An amount alone never closes a match; anything uncertain goes to review.</p>
      </section>
      <section className={s.section} aria-labelledby="samples">
        <h2 className={s.h2} id="samples">Download sample files</h2>
        <p className={s.small}>A fictional company (&ldquo;Kestrelbay Synthetic&rdquo;, entity ENT-SG-SYN, SGD). Every name, number, address and hash in them is made up, so on a live deployment the chain cannot confirm these payments and they go to review rather than being matched.</p>
        <ul className={g.downloadList}>
          {SAMPLES.map((x) => (
            <li key={x.file}><a href={`/samples/${x.file}`} download>{x.label}</a> <span className={s.small}>(upload as &ldquo;{x.type}&rdquo;)</span> <span className={`${s.small} ${g.mono}`}>{x.file}</span></li>
          ))}
        </ul>
      </section>
    </>
  );
}
