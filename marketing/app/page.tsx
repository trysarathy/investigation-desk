import Link from "next/link";
import "./home-v3.css";
import { APP_LINKS } from "@/lib/site";
import { pageMeta } from "@/lib/meta";

/*
 * Website v3 homepage, word for word from docs/design/website-v3/mockup.html (approved by Aashmiin, 22 Dec 2026).
 * Every amount, address, invoice and company on this page is sample data for a fictional company (Kestrelbay).
 * We are in demo: no cost figures anywhere (founder, 22 Dec 2026). Journal entries post only after sign-off.
 */
export const metadata = pageMeta(
  "Stablecoin payments, matched to invoices",
  "Clearline matches each USDC and USDT payment to the invoice it paid, explains every difference in plain English, and prepares the entries for your books. Read-only. Never holds keys. Never moves money.",
  "/",
);

const caps: [string, string, string, string?][] = [
  ["01", "Reads every payment", "Paste your receiving addresses. Clearline reads USDC and USDT arriving on Ethereum, Tron and Base, and waits until each one is final."],
  ["02", "Matches it to the invoice", "Every match carries a confidence and a reason you can read. When it is not sure, it does not guess. It asks a person."],
  ["03", "Explains every difference", "Fees, short payments, overpayments, wrong networks and duplicates, each named in plain English with the amount still open."],
  ["04", "Gives exceptions an owner", "A queue with owners, age targets, comments and saved views, so nothing sits unexplained at month end."],
  ["05", "Prepares your journal entries", "Balanced debit and credit lines for every approved match, ready for Xero. Nothing posts until a second person approves.", "POSTS ONLY AFTER SIGN-OFF"],
  ["06", "Hands your auditor the proof", "A monthly evidence pack: every payment, its on-chain record, its match, who approved it and when. The audit log checks itself for tampering."],
];

type Tone = "amber" | "coral" | "ink";
const cases: [string, string, string, string, Tone, string][] = [
  ["01", "A fee is taken on the way", "Invoice 2,500.00 · received 2,487.60", "Recognises the transfer fee, books the 12.40 as a fee and closes the invoice. You see the difference, not a false short payment.", "amber", "MATCHED WITH DIFFERENCE"],
  ["02", "Paid on the wrong network", "Asked for Tron · sent on Ethereum", "Finds the money where it actually landed, flags it with the network it came on, and tells you what to do next. No one has to guess where it went.", "coral", "WRONG CHAIN"],
  ["03", "Two customers pay the same amount", "1,200.00 and 1,200.00 · same day", "There is no invoice number on chain, so it uses the evidence: sender address, payment history, timing. It shows its reasoning, and holds back when the evidence is thin.", "ink", "MATCHED WITH REASON"],
  ["04", "Paid too little, or too much", "Short by 400.00 · over by 85.00", "Opens an exception with the exact amount still owed or to refund, gives it an owner and an age target, and keeps the invoice open until it is settled.", "coral", "UNDER / OVERPAYMENT"],
  ["05", "Paid twice", "Same invoice · two transfers", "Matches the first payment and flags the second as a duplicate, so it never counts as revenue by mistake.", "coral", "DUPLICATE PAYMENT"],
  ["06", "Money from a wallet you have never seen", "No customer on file", "Puts it in the queue as unidentified, with everything known about the sender, until someone on your team claims it.", "coral", "UNKNOWN WALLET"],
  ["07", "The payment is not final yet", "2 of 19 confirmations", "Waits for the confirmations each network needs. If the chain rolls back, the match is taken back with it, before anything reaches your books.", "amber", "PENDING FINALITY"],
  ["08", "A look-alike token arrives", "\u201cUSDT\u201d from an unknown contract", "Checks the token contract, not the name. A fake never counts as payment.", "coral", "NOT COUNTED"],
  ["09", "Your books are in another currency", "USDT received · SGD books", "Converts only at a recorded exchange rate, with its source shown and approved by a second person. No silent rates.", "ink", "RATE RECORDED"],
];

const steps: [string, string, string][] = [
  ["Add your wallets", "Paste your receiving addresses. The network is detected for you. Nothing to sign, no keys shared.", "0x… · T…"],
  ["Bring your invoices", "Upload a CSV, or read them straight from Xero.", "invoices.csv · Xero"],
  ["Review and approve", "Clearline matches and explains. Your team works the exceptions. A second person approves.", "maker · checker"],
  ["Close the month", "Entries go to your books and the evidence pack goes to your auditor.", "journal · evidence.csv"],
];

const security: [string, string][] = [
  ["Two people for every decision that matters", "Matches, exchange rates and postings are made by one person and approved by another."],
  ["An audit log that checks itself", "Every action is recorded. If an entry is edited or removed, Clearline says so."],
  ["Your data stays yours", "Each company sees only its own workspace. Sensitive fields are encrypted."],
  ["Roles for your whole team", "Admins, finance and approvers each see and do only what their role allows."],
];

/** Faint dot field, drawn as an SVG pattern in stepped bands (the site uses no gradients). */
function Dots({ id }: { id: string }) {
  return (
    <svg className="h3-dots" aria-hidden="true" focusable="false">
      <defs><pattern id={id} width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="14" cy="14" r="1" className="h3-dot" /></pattern></defs>
      <rect width="100%" height="45%" fill={`url(#${id})`} />
      <rect y="45%" width="100%" height="15%" fill={`url(#${id})`} opacity=".6" />
      <rect y="60%" width="100%" height="15%" fill={`url(#${id})`} opacity=".3" />
    </svg>
  );
}

export default function Home() {
  return (
    <main id="main" className="v3-home v3-dark">
      <section className="h3-hero" aria-labelledby="hero-title">
        <Dots id="dots-hero" />
        <div className="v3-wrap h3-rel">
          <p className="h3-pill"><span className="h3-dot-amber" aria-hidden="true" />Read-only. Never holds keys. Never moves money.</p>
          <h1 id="hero-title" className="v3-serif">Every stablecoin payment, <em>accounted for.</em></h1>
          <p className="h3-lede">Clearline matches each USDC and USDT payment to the invoice it paid, explains every difference in plain English, and prepares the entries for your books.</p>
          <div className="h3-ctas">
            <a className="v3-btn v3-btn-amber" href={APP_LINKS.demo} data-cta="main">Try the live demo <span className="h3-arrow" aria-hidden="true">→</span></a>
            <a className="v3-btn v3-btn-ghost" href={APP_LINKS.signUp}>Create a workspace</a>
          </div>
          <p className="h3-signup">No account needed for the demo. It uses sample data for a fictional company.</p>
        </div>

        <div className="h3-horizon" aria-hidden="true">
          <svg width="1800" height="300" viewBox="0 0 1800 300" fill="none">
            <ellipse cx="900" cy="900" rx="1100" ry="820" className="h3-arc1" />
            <ellipse cx="900" cy="900" rx="980" ry="760" className="h3-arc2" />
            <ellipse cx="900" cy="900" rx="860" ry="700" className="h3-arc3" />
            <path d="M520 140 A 1100 820 0 0 1 1280 140" className="h3-arc-amber" />
          </svg>
        </div>

        <figure className="h3-match v3-wrap" aria-label="Sample match, fictional company">
          <div className="h3-card">
            <div className="h3-k">On chain · Tron</div>
            <div className="h3-v">2,487.60 <span>USDT</span></div>
            <div className="h3-s">from TQ7k…9fRa · 19 confirmations</div>
          </div>
          <div className="h3-link"><span>MATCHED · 98%</span></div>
          <div className="h3-card">
            <div className="h3-k">Invoice · INV-2041</div>
            <div className="h3-v">2,500.00 <span>USDT</span></div>
            <div className="h3-s">Kestrelbay Trading · due 30 Nov</div>
          </div>
          <figcaption className="h3-reason">Reason: <b>same sender as the last 3 invoices, paid 2 days after issue.</b> Difference of 12.40 is a transfer fee, booked as a fee, not a short payment.</figcaption>
        </figure>
      </section>

      <div className="h3-reads v3-wrap" aria-label="What Clearline reads">
        <span className="v3-eyebrow">Reads</span>
        {["USDC", "USDT", "Ethereum", "Tron", "Base", "Xero", "CSV"].map(r => <span key={r}>{r}</span>)}
      </div>

      <section id="product" className="h3-sec" aria-labelledby="product-title">
        <div className="v3-wrap">
          <div className="h3-head">
            <p className="v3-eyebrow">What Clearline does</p>
            <h2 id="product-title" className="v3-serif">From a wallet address to a <em>closed month.</em></h2>
            <p>Everything a finance team needs to take stablecoin payments without a spreadsheet and a block explorer open side by side.</p>
          </div>
          <div className="h3-grid">
            {caps.map(([n, h, p, tag]) => (
              <div className="h3-cap" key={n}>
                <span className="h3-n">{n}</span><h3>{h}</h3><p>{p}</p>{tag ? <span className="h3-tag">{tag}</span> : null}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="resolve" className="h3-sec v3-paper h3-paper" aria-labelledby="resolve-title">
        <div className="v3-wrap">
          <div className="h3-head">
            <p className="v3-eyebrow">How it resolves the mess</p>
            <h2 id="resolve-title" className="v3-serif">Stablecoins settle in seconds. <em>Closing the books still takes days.</em></h2>
            <p>Here is what goes wrong when customers pay in stablecoins, and exactly what Clearline does about each one.</p>
          </div>
          <div className="h3-ledger" role="table" aria-label="Nine cases and what Clearline does">
            <div className="h3-lhead" role="row"><span role="columnheader">Case</span><span role="columnheader">When this happens</span><span role="columnheader">Clearline does this</span><span role="columnheader">Shows as</span></div>
            {cases.map(([i, h, ex, p, tone, chip]) => (
              <div className="h3-row" role="row" key={i}>
                <span className="h3-i" role="cell">{i}</span>
                <div role="cell"><h3>{h}</h3><div className="h3-ex">{ex}</div></div>
                <p role="cell">{p}</p>
                <span role="cell" className="h3-chipcell"><span className={"h3-chip h3-c-" + tone}>{chip}</span></span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="how" className="h3-sec" aria-labelledby="how-title">
        <div className="v3-wrap">
          <div className="h3-head">
            <p className="v3-eyebrow">How it works</p>
            <h2 id="how-title" className="v3-serif">Four steps. <em>No keys, no spreadsheet.</em></h2>
          </div>
          <ol className="h3-steps">
            {steps.map(([h, p, m], i) => (
              <li className="h3-step" key={h}><div className="h3-b" aria-hidden="true">{i + 1}</div><h3>{h}</h3><p>{p}</p><div className="h3-m">{m}</div></li>
            ))}
          </ol>
        </div>
      </section>

      <section id="security" className="h3-sec h3-top" aria-labelledby="security-title">
        <div className="v3-wrap h3-two">
          <div className="h3-head">
            <p className="v3-eyebrow">Security</p>
            <h2 id="security-title" className="v3-serif">Read-only, <em>by design.</em></h2>
            <p>Clearline only reads public blockchain data and the files you give it. There is nothing to steal that could move your money.</p>
            <ul className="h3-never" aria-label="Clearline never">
              {["holds keys", "moves funds", "signs transactions", "posts without approval"].map(t => <li key={t}><span aria-hidden="true">×</span> <span className="h3-sr">never </span>{t}</li>)}
            </ul>
          </div>
          <div className="h3-list">
            {security.map(([b, p], i) => (
              <div className="h3-li" key={b}><span className="h3-x">{String(i + 1).padStart(2, "0")}</span><div><b>{b}</b><p>{p}</p></div></div>
            ))}
          </div>
        </div>
      </section>

      <section id="developers" className="h3-sec h3-top" aria-labelledby="dev-title">
        <div className="v3-wrap h3-dev">
          <div className="h3-head">
            <p className="v3-eyebrow">For developers</p>
            <h2 id="dev-title" className="v3-serif">An API your finance team <em>will trust.</em></h2>
            <p>Read transfers, matches and exceptions with a scoped key. Get a signed webhook the moment a payment is matched.</p>
            <div className="h3-endpoints">
              <div><b>GET</b>/v1/transfers</div>
              <div><b>GET</b>/v1/matches</div>
              <div><b>GET</b>/v1/exceptions</div>
              <div><b>POST</b>your-url · signed webhook</div>
            </div>
          </div>
          <div className="h3-code">
            <div className="h3-bar"><span className="h3-on">match.js</span><span>webhook.json</span></div>
            <pre tabIndex={0} aria-label="Example request, sample data"><span className="h3-k3">{"// every match comes with its reason"}</span>{"\n"}<span className="h3-k1">const</span>{" res = "}<span className="h3-k1">await</span>{" fetch("}<span className="h3-k4">{"`${BASE}/v1/matches`"}</span>{", {\n  headers: { Authorization: "}<span className="h3-k4">{"`Bearer ${KEY}`"}</span>{" },\n});\n"}<span className="h3-k1">const</span>{" { data } = "}<span className="h3-k1">await</span>{" res.json();\n\n"}<span className="h3-k3">{"// sample data, fictional company\n// {\n//   invoice:    \"INV-2041\",\n//   received:   \"2487.60 USDT\",\n//   status:     \"matched_with_difference\",\n//   confidence: 0.98,\n//   reason:     \"Fee deducted; same sender; after invoice\"\n// }"}</span></pre>
          </div>
        </div>
      </section>

      <section id="early-access" className="h3-sec h3-top" aria-labelledby="early-title">
        <div className="v3-wrap">
          <div className="h3-head">
            <p className="v3-eyebrow">Early access</p>
            <h2 id="early-title" className="v3-serif">We are in demo. <em>Try it with us.</em></h2>
            <p>Clearline is early. Open the demo, paste a wallet address, and tell us what you would need to close your month with it. What you tell us decides what we build next.</p>
          </div>
          <div className="h3-early">
            <div className="h3-early-l">
              <p className="v3-eyebrow h3-muted">No pricing yet</p>
              <p className="v3-serif h3-big">Demo with us, <em>and tell us.</em></p>
              <div className="h3-early-ctas">
                <a className="v3-btn v3-btn-amber" href={APP_LINKS.demo}>Try the live demo <span className="h3-arrow" aria-hidden="true">→</span></a>
                <Link className="v3-btn v3-btn-ghost" href="/contact">Tell us what you need</Link>
              </div>
            </div>
            <ul className="h3-early-r">
              <li>The live demo, with sample data for a fictional company</li>
              <li>Try a real wallet address and see what Clearline reads</li>
              <li>A call with the founder, one to one</li>
              <li>Your feedback goes straight into what we build next</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="h3-final" aria-labelledby="final-title">
        <Dots id="dots-final" />
        <div className="v3-wrap h3-rel">
          <h2 id="final-title" className="v3-serif">See your own wallet, <em>matched.</em></h2>
          {/* The app's sign-up page does not read an email from the address, so the typed email is not sent (the input has no name). */}
          <form className="h3-form" action={APP_LINKS.signUp} method="get">
            <label className="h3-sr" htmlFor="work-email">Work email</label>
            <input id="work-email" type="email" placeholder="Work email" autoComplete="email" />
            <button className="v3-btn v3-btn-amber" type="submit">Create a workspace</button>
          </form>
          <p className="h3-small">We email you a sign-in code. No password. Or <a href={APP_LINKS.demo}>open the live demo</a> first.</p>
        </div>
      </section>
    </main>
  );
}
