import ContactForm from "@/components/ContactForm";
import { Arrow, PageHead } from "@/components/V3Page";
import { APP_LINKS, BOOKING_URL, LINKEDIN, mailto } from "@/lib/site";
import { pageMeta } from "@/lib/meta";

export const metadata = pageMeta(
  "Contact",
  "Tell Clearline's founder what you would need to close your month with stablecoin payments. Booking link pending. Never send payment records, beneficiary details or credentials.",
  "/contact",
);

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export default function Contact() {
  return (
    <main id="main" className="v3-page v3-dark">
      <PageHead eyebrow="Contact" title={<>Tell us <em>what you need.</em></>}
        actions={<>
          <a className="v3-btn v3-btn-amber" href={mailto("Clearline: what we would need")} data-cta="main">Email the founder <Arrow /></a>
          <a className="v3-btn v3-btn-ghost" href={APP_LINKS.demo}>Try the live demo</a>
        </>}>
        <p>A few sentences are enough: which payments are hard to match, who owns the exceptions, and what you use today. Aashmiin Kaur reads and replies to every email herself.</p>
      </PageHead>

      <section className="p3-section" aria-label="Ways to reach the founder">
        <div className="v3-wrap p3-two">
          <ContactForm />
          <div>
            <div className="p3-card">
              <p className="p3-label">Talk to the founder</p>
              {BOOKING_URL
                ? <p><a className="p3-link" href={BOOKING_URL} {...ext}>Choose a time<span className="sr-only"> (opens in a new tab)</span></a></p>
                : <p>Booking link pending. Until it is set up, email to arrange a time.</p>}
            </div>
            <div className="p3-card">
              <p className="p3-label">LinkedIn</p>
              <p><a className="p3-link" href={LINKEDIN} {...ext}>Aashmiin Kaur<span className="sr-only"> (opens in a new tab)</span></a></p>
            </div>
          </div>
        </div>
        <div className="v3-wrap">
          <p className="p3-note">Do not send payment records, statements, beneficiary details, account numbers, identity documents, credentials or wallet keys. If a historical-case evaluation makes sense later, data terms are agreed in writing first.</p>
        </div>
      </section>
    </main>
  );
}
