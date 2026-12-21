import type { Metadata } from "next";
import Link from "next/link";
import g from "@/components/merchant/screens-g2.module.css";
import { merchantMember } from "@/server/merchant-page";
import { selfServeOrgOf } from "@/server/self-signup/org";
import { mfaGraceOf } from "@/server/mfa-gate";
import { isAppRole, ROLE_LABELS } from "@/server/authz";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { gettingStartedFacts, gettingStartedSteps, type StepKey, type StepState } from "@/server/getting-started";

export const metadata: Metadata = { title: "How to get started" };

const STATE_LABEL: Record<StepState, string> = { done: "Done", next: "Next", todo: "To do", unknown: "Not visible to your role" };

/** The screen that does each step. */
const ACTION: Record<StepKey, { href: string; label: string }> = {
  entity: { href: "/control/merchant/setup?step=entities", label: "Add your company" },
  wallets: { href: "/control/merchant/wallets", label: "Open Wallets" },
  team: { href: "/control/merchant/admin#invite-h", label: "Invite people" },
  mfa: { href: "/control/security", label: "Open Security" },
  invoices: { href: "/control/merchant/uploads", label: "Upload files" },
  run: { href: "/control/merchant/runs", label: "Open Runs" },
  review: { href: "/control/merchant/reconciliation", label: "Open Reconciliation" },
};

const HELP: Record<StepKey, React.ReactNode> = {
  entity: <>The legal entity whose payments you reconcile, with its currency and time zone. To try the sample files below, use the code <code>ENT-SG-SYN</code> and SGD.</>,
  wallets: <>Public addresses only, on Ethereum or Tron, up to 50 at a time. Clearline reads USDC and USDT sent to them. It never asks for a private key and cannot move money.</>,
  team: <>Clearline keeps preparing and approving apart, so an Admin can do neither. Invite one person as Finance and a different person as Approver. Done when both have accepted.</>,
  mfa: <>A passkey or an authenticator app. Admins and Approvers need it.</>,
  invoices: <>A CSV or Excel file with an invoice number, amount and currency. Choose &ldquo;Orders or invoices&rdquo;, check the columns, validate, confirm, then press &ldquo;Bring into reconciliation&rdquo;. If you use a payment provider, upload its export the same way: it names the invoice each payment was for. Without one, open Reconciliation after the run, pick a payment to your wallet and the invoice it paid, and an Approver confirms the match.</>,
  run: <>Clearline reads your wallets and compares every payment with your invoices. Run it again whenever you add a file.</>,
  review: <>See the results in <Link href="/control/merchant/payments">Transactions</Link> and what needs a person in <Link href="/control/merchant/exceptions">Exceptions</Link>. A payment is never matched by amount alone. Where one needs a person, Finance proposes the match in Reconciliation and an Approver decides in <Link href="/control/merchant/approvals">Approvals</Link>.</>,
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
  const checklist = gettingStartedSteps(await gettingStartedFacts(ctx), grace != null, ctx.role);
  const doneCount = checklist.filter((x) => x.state === "done").length;
  return (
    <>
      <h1 className={s.title}>How to get started</h1>
      <p className={s.lede}>From your wallets and invoices to matched payments, in seven steps. Clearline is read-only: it never holds, sends or converts money.</p>
      <p className={s.small}>Pilot: anonymised or sample files only until your data agreement is signed.</p>
      {welcome ? (
        <section className={s.section} aria-labelledby="welcome" data-testid="self-serve-welcome">
          <h2 className={s.h2} id="welcome">Your organisation is ready</h2>
          <p>You are its Admin. Start with step 1: the base currency is filled in as {welcome.baseCurrency} and its time zone as {welcome.timezone}.</p>
          <p>{grace ? <>Set up two-factor sign-in on the <Link href="/control/security">Security page</Link>: a passkey (Face ID, Touch ID, Windows Hello or a security key) or an authenticator app. You can work without it until {grace.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: welcome.timezone })} ({welcome.timezone}).</> : <>Two-factor sign-in is set up for your account. You can manage it on the <Link href="/control/security">Security page</Link>.</>}</p>
          <p className={s.small}>You can also look around the sample company (fictional data) with the organisation switcher at the top of the page.</p>
        </section>
      ) : null}
      <section className={s.section} aria-labelledby="checklist" data-testid="start-checklist">
        <h2 className={s.h2} id="checklist">Your checklist</h2>
        <p className={s.small} data-testid="start-progress">{doneCount} of {checklist.length} steps done{doneCount === checklist.length ? ": your first reconciliation is complete." : "."}</p>
        <ol className={g.checklist}>
          {checklist.map((x, i) => (
            <li key={x.key} data-state={x.state} data-testid={`start-step-${x.key}`} aria-current={x.state === "next" ? "step" : undefined}>
              <span className={g.stepTitle}>{i + 1}. {x.title}</span>
              <span className={`${s.tag} ${x.state === "done" ? s.tagVerified : ""}`}>{STATE_LABEL[x.state]}</span>
              <span className={g.stepWho}>{x.who}</span>
              <p className={g.stepHelp}>{HELP[x.key]}</p>
              {x.state === "next" ? (x.mine
                ? <p className={g.stepHelp}><Link className={m.cta} href={ACTION[x.key].href} data-testid="start-next">{ACTION[x.key].label}</Link></p>
                : <p className={g.stepHelp} data-testid="start-waiting"><strong>Waiting for: {x.who}.</strong> Your role ({isAppRole(ctx.role) ? ROLE_LABELS[ctx.role] : ctx.role}) cannot do this step.</p>)
                : x.state !== "unknown" && x.mine ? <p className={g.stepHelp}><Link href={ACTION[x.key].href}>{ACTION[x.key].label}</Link></p> : null}
            </li>
          ))}
        </ol>
      </section>
      <section className={s.section} aria-labelledby="xero">
        <h2 className={s.h2} id="xero">Using Xero or QuickBooks?</h2>
        <p className={s.small}>An Admin can connect either one on <Link href="/control/merchant/ledger">Ledger connection</Link>, where this deployment offers it. Bring its invoices in on <Link href="/control/merchant/uploads">Uploads</Link>, then add the open ones to matching with one button on <Link href="/control/merchant/invoices">Invoices</Link>. Clearline adds none by itself, so an invoice you also uploaded is not listed twice.</p>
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
