import Link from "next/link";
import { Arrow, PageHead, Rows } from "@/components/V3Page";
import { APP_LINKS, EMAIL, FORM_ENABLED, mailto } from "@/lib/site";
import { pageMeta } from "@/lib/meta";

export const metadata = pageMeta(
  "Privacy",
  "How the Clearline website handles information: no analytics or tracking, fonts served from this site, email to the founder's university mailbox, and a separate demo in the Clearline app.",
  "/privacy",
);

export default function Privacy() {
  const rows: [string, string][] = [
    ["Who we are", "Clearline is an early-stage project run by Aashmiin Kaur in Singapore. It is not yet an incorporated company with a dedicated privacy officer; questions go to the founder directly."],
    ["Hosting", "This website is static and hosted on Vercel, which processes standard connection data (such as IP address and request logs) to deliver pages. We do not receive or use those logs for marketing."],
    ["Analytics and cookies", "None. The site sets no cookies, runs no analytics and loads no advertising or social tracking scripts. Fonts are served from this site, not from a third-party font service."],
    ["Email", "If you email " + EMAIL + ", your message is held in the founder's Singapore Management University mailbox, under the university's email arrangements. It is used only to reply to you and is not added to a mailing list."],
    ["Web form", FORM_ENABLED ? "The contact form is processed by Formspree, a third-party form service, which forwards your message to the founder." : "There is no web form on this site at the moment. Nothing you type on this website is collected."],
    ["The demo", "The demo at " + APP_LINKS.demo + " is part of the Clearline app, not this website. It shows sample data for a fictional company. Do not enter payment records, credentials or keys there."],
    ["Payment records", "Never send payment records, beneficiary details, statements, credentials or keys through this website or by email. Any historical-case evaluation needs written data terms first."],
    ["Your requests", "You can ask what information we hold about you, or ask us to correct or delete it, by emailing the founder."],
  ];
  return (
    <main id="main" className="v3-page v3-dark">
      <PageHead eyebrow="Privacy" title={<>Privacy, <em>plainly.</em></>}
        actions={<a className="v3-btn v3-btn-amber" href={mailto("Privacy question")} data-cta="main">Ask a privacy question <Arrow /></a>}>
        <p>What this website collects (very little), who processes it, and what never to send us. Last updated 22 December 2026.</p>
      </PageHead>
      <section className="p3-section" aria-label="Privacy notice">
        <div className="v3-wrap">
          <Rows rows={rows} heading="h2" />
          <p className="p3-note">This is a provisional notice describing the website as built. It has not been reviewed by a lawyer, and it does not claim compliance with any privacy law. Uploading confidential financial data is disabled on this site until a security review, data-handling terms and the necessary controls are in place. If you want to try Clearline on your own past payments, <Link className="p3-link" href="/contact">talk to us first</Link>: we agree the scope and how the data is handled, in writing, before anything is shared.</p>
        </div>
      </section>
    </main>
  );
}
