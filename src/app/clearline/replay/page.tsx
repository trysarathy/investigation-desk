/**
 * Public replay demo (master prompt v3 §10 screen 11): no login, a persistent banner, a deterministic five-step tour
 * along the clear line (connect → match → exception → fix → certificate), resettable from any step. Every number is
 * what the matching engine decides on the month; nothing is written, nothing is fetched from the network.
 * /clearline/* is the synthetic console and is never behind the pilot gates (src/middleware.ts).
 */
import type { Metadata } from "next";
import Link from "next/link";
import { LinkBtn, Notice, Panel } from "@/components/clearline/ui";
import { SuggestedFixPanel } from "@/components/merchant/suggested-fix";
import { buildTour, replayConfig, replaySource, stepIndex, TOUR_STEPS, type Tour } from "@/lib/clearline/replay/tour";
import { monthWorld, toReconcileInputs } from "@/lib/clearline/synthetic";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";

export const metadata: Metadata = { title: "Replay demo" };
export const dynamic = "force-dynamic";

// the month and the engine are deterministic, so one tour per server process is the same tour every time
let cached: Tour | null = null;
const tour = () => (cached ??= buildTour(toReconcileInputs(monthWorld())));

const fmt = (n: number) => n.toLocaleString("en-GB");
const NETWORK: Record<string, string> = { ethereum: "Ethereum", tron: "Tron", polygon: "Polygon", base: "Base", arbitrum: "Arbitrum", bsc: "BNB Chain" };

export default async function ReplayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const i = stepIndex(sp.step);
  const step = TOUR_STEPS[i];
  const t = tour();
  const source = replaySource(replayConfig({ CLEARLINE_REPLAY_ADDRESS: process.env.CLEARLINE_REPLAY_ADDRESS }));
  return (
    <div data-testid="replay">
      <div role="status" data-testid="replay-banner" style={{ position: "sticky", top: 0, zIndex: 5 }}>
        <Notice info><strong>{source.banner}</strong></Notice>
      </div>
      <h1>Replay demo</h1>
      <p>A five-minute tour of one month along the clear line. Every number below is what the matching engine decided on this month. {source.note}</p>

      <nav aria-label="Replay steps">
        <ol style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px", listStyle: "none", padding: 0 }}>
          {TOUR_STEPS.map((s, n) => (
            <li key={s.id}>
              <Link href={`/clearline/replay?step=${n + 1}`} aria-current={n === i ? "step" : undefined} style={n === i ? { fontWeight: 600 } : undefined}>
                {n + 1}. {s.title}
              </Link>
            </li>
          ))}
        </ol>
      </nav>

      <Panel title={`${i + 1} of ${TOUR_STEPS.length} · ${step.title}`} id="replay-step">
        <div data-step={step.id}>
          {step.id === "connect" && (
            <>
              <p>Clearline reads the month&apos;s stablecoin transfers into the company&apos;s wallets and its open invoices. It only reads: it never holds money or keys.</p>
              <ul>
                {t.connect.transfersByNetwork.map((n) => <li key={n.network}>{NETWORK[n.network] ?? n.network}: {fmt(n.transfers)} transfers read</li>)}
                <li>{fmt(t.connect.invoices)} invoices across {fmt(t.connect.entities)} companies</li>
              </ul>
              <p>To try it with your own wallets, use <Link href="/clearline/first-close">First close</Link>.</p>
            </>
          )}
          {step.id === "match" && (
            <>
              <p>{fmt(t.match.payments)} payments decided: <strong>{fmt(t.match.matched)} matched</strong>, {fmt(t.match.review)} held for a person to review, {fmt(t.match.exceptions)} exceptions. {fmt(t.match.unpaid)} invoices received no payment this month and stay owed.</p>
              {t.match.example && <p>For example, {t.match.example.band} confidence: &ldquo;{t.match.example.sentence}&rdquo;</p>}
              <p>Nothing is closed on a guess: a payment the engine cannot tie is held for review, never matched.</p>
            </>
          )}
          {step.id === "exception" && (t.exception ? (
            <>
              <p><strong>{t.exception.typeLabel}</strong> · {t.exception.orderId}</p>
              <p>&ldquo;{t.exception.sentence}&rdquo;</p>
              {t.exception.wouldDecide && <p>What would decide it: {t.exception.wouldDecide}</p>}
            </>
          ) : <p>No exceptions this month.</p>)}
          {step.id === "fix" && (t.fix && t.exception ? (
            <SuggestedFixPanel fix={t.fix} currency={t.exception.currency} decimals={FIAT_DECIMALS[t.exception.currency as FiatCurrency] ?? 2} entryDate={null} postingEnabled={false} footer="In the product, choosing a fix sends it to the right person for approval; nothing is posted until it is approved. This tour changes nothing." />
          ) : <p>Nothing to fix this month.</p>)}
          {step.id === "certificate" && (
            <>
              <p data-testid="replay-certificate"><strong>{t.certificate.closed ? "Month closed" : "Month not closed"}</strong></p>
              <p>{t.certificate.sentence}</p>
              <p>In the product the certificate is a signed PDF and JSON with every check, source and open item; re-running the month gives the same result hash.</p>
            </>
          )}
        </div>
      </Panel>

      <p style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {i > 0 && <LinkBtn href={`/clearline/replay?step=${i}`} kind="ghost">Back</LinkBtn>}
        {i < TOUR_STEPS.length - 1 && <LinkBtn href={`/clearline/replay?step=${i + 2}`} kind="primary">Next: {TOUR_STEPS[i + 1].title}</LinkBtn>}
        <LinkBtn href="/clearline/replay" kind="ghost">Start over</LinkBtn>
      </p>
    </div>
  );
}
