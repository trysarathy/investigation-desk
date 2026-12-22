import Link from "next/link";
import { Arrow, Rows } from "@/components/V3Page";
import { APP_LINKS, EMAIL, LINKEDIN, mailto } from "@/lib/site";
import { pageMeta } from "@/lib/meta";

export const metadata = pageMeta(
  "About the founder",
  "Clearline is built in Singapore by Aashmiin Kaur, 19, a second-year Accountancy student at Singapore Management University with a second major in Finance. What exists, what does not, and what she is still learning.",
  "/about",
);

const EXISTS: [string, string][] = [
  ["A workspace that matches stablecoin payments to invoices", "It explains every match and leaves the hard cases to a person."],
  ["A live demo anyone can open", "On sample data for a fictional company, Kestrelbay."],
  ["A read-only API and signed webhooks", "Described on the Developers page, with what is not built yet."],
];

const NOT_YET: [string, string][] = [
  ["Customers, partners or investors.", "None yet."],
  ["A paid plan.", "We are in demo, so we just say: demo with us, and tell us."],
  ["A team beyond me.", "I use AI software tools for parts of the engineering and drafting, and I review what ships."],
];

const LEARNING: [string, string][] = [
  ["How the work is divided", "How finance teams that receive stablecoins divide the work between operations, finance and compliance."],
  ["Licensing and regulation", "The licensing and regulatory requirements that would apply as Clearline grows, in Singapore and elsewhere."],
  ["Running it reliably", "What it takes to run financial software reliably and securely for other people's money data."],
  ["What to fix first", "Which part of the month-end close, if any, a team would want fixed first."],
];

export default function About() {
  return (
    <main id="main" className="v3-page v3-dark">
      <div className="p3-head">
        <div className="v3-wrap p3-founder">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="p3-founder-photo" src="/founder.jpg" alt="Aashmiin Kaur" width={120} height={150} />
          <div>
            <p className="v3-eyebrow">About · Singapore</p>
            <h1 className="v3-serif">Aashmiin Kaur, <em>founder.</em></h1>
            <div className="p3-lede"><p>I&rsquo;m 19 and in my second year of Accountancy at Singapore Management University, with a second major in Finance. I&rsquo;m building Clearline in Singapore, mostly in the evenings around classes.</p></div>
            <div className="p3-actions">
              <a className="v3-btn v3-btn-amber" href={mailto("Hello from the Clearline website")} data-cta="main">Email Aashmiin <Arrow /></a>
              <a className="v3-btn v3-btn-ghost" href={LINKEDIN}>LinkedIn</a>
            </div>
          </div>
        </div>
      </div>

      <section className="p3-section" aria-labelledby="why">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Why Clearline</p>
            <h2 id="why" className="v3-serif" style={{ marginTop: 18 }}>The question behind it</h2>
          </div>
          <div className="p3-lede" style={{ marginTop: 0 }}>
            <p>Studying accountancy, I kept returning to one gap: a payment can be &ldquo;completed&rdquo; in one system and still unexplained in the books. The people responsible for it often rebuild the story by hand from wallets, statements and email.</p>
            <p>Clearline is my attempt to keep that story on one record: what arrived, which invoice it pays, why, and what still needs a person.</p>
          </div>
        </div>
      </section>

      <section className="p3-section" aria-labelledby="exists">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Where it stands</p>
            <h2 id="exists" className="v3-serif" style={{ marginTop: 18 }}>What exists</h2>
            <p className="p3-sub"><a className="p3-link" href={APP_LINKS.demo}>Try the live demo</a></p>
          </div>
          <Rows rows={EXISTS} />
        </div>
      </section>

      <section className="p3-section" aria-labelledby="not-yet">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Gaps</p>
            <h2 id="not-yet" className="v3-serif" style={{ marginTop: 18 }}>What does not exist yet</h2>
          </div>
          <Rows rows={NOT_YET} gap />
        </div>
      </section>

      <section className="p3-section" aria-labelledby="learning">
        <div className="v3-wrap p3-two">
          <div>
            <p className="v3-eyebrow">Still learning</p>
            <h2 id="learning" className="v3-serif" style={{ marginTop: 18 }}>What I do not know yet</h2>
            <p className="p3-sub">If you work on any of these, I would value an honest conversation: <a className="p3-link" href={"mailto:" + EMAIL}>{EMAIL}</a>, <a className="p3-link" href={LINKEDIN}>LinkedIn</a> or the <Link className="p3-link" href="/contact">contact page</Link>.</p>
          </div>
          <Rows rows={LEARNING} />
        </div>
      </section>
    </main>
  );
}
