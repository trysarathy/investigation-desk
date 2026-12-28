/**
 * v3 Step 5: the components page (master prompt §8/§10, used instead of Storybook; DECISIONS B12). Every state of each
 * design-system component, rendered from the same code the screens use. Illustrative states only: no customer data.
 */
import type { Metadata } from "next";
import { CompletenessMeter, CostWaterfall, FixPreview, EvidenceRail, HashPill, MiniRail, RAIL_STAGES, SafetyAlert, type RailInput } from "@/components/ui";

export const metadata: Metadata = { title: "Components" };

const proven = (): RailInput => RAIL_STAGES.map((s) => ({ stage: s.id, state: "proven" as const }));
const EXAMPLES: { title: string; nodes: RailInput }[] = [
  { title: "Every step proven", nodes: proven() },
  { title: "Settlement is a provider claim only", nodes: proven().map((n) => (n.stage === "settlement" ? { ...n, state: "claimed" as const } : n)) },
  {
    title: "Waiting for the bank",
    nodes: proven().map((n) => (n.stage === "bank" ? { stage: n.stage, state: "pending" as const, waitingFor: "the next bank statement" } : n)),
  },
  { title: "No on-chain transfer found", nodes: proven().map((n) => (n.stage === "chain" ? { ...n, state: "missing" as const } : n.stage === "settlement" || n.stage === "bank" ? { ...n, state: "pending" as const } : n)) },
];

const EX_TX = "3f6c0e2a9b1d4c7e8f0a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70";
const EX_KNOWN = "TExampleKnownAddr000000000000AbCd";
const EX_LOOKALIKE = "TExampleXXXXXXXXXXXXXXXXXXXXXAbCd";

export default function ComponentsPage() {
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "24px 16px" }}>
      <h1>Components</h1>
      <p>The Clearline design system, rendered from the code the screens use. Illustrative states, no customer data.</p>
      <h2>Clear line (EvidenceRail)</h2>
      <p>Solid = proven. Dashed with ? = provider claim only. Hollow ring = pending, and says what it waits for. Cross = missing.</p>
      {EXAMPLES.map((e) => (
        <section key={e.title} style={{ margin: "24px 0" }}>
          <h3>{e.title}</h3>
          <EvidenceRail nodes={e.nodes} />
        </section>
      ))}
      <h2>Mini rail (table rows)</h2>
      <table>
        <tbody>
          {EXAMPLES.map((e) => (
            <tr key={e.title}><td style={{ paddingRight: 16 }}>{e.title}</td><td><MiniRail nodes={e.nodes} /></td></tr>
          ))}
        </tbody>
      </table>
      <h2>Cost waterfall</h2>
      <p>Illustrative amounts. Every number is exact; the difference is signed and compared with the tolerance.</p>
      <section style={{ margin: "24px 0" }}>
        <h3>Inside tolerance</h3>
        <CostWaterfall currency="USD" decimals={2} invoiceMinor={500_000n} toleranceMinor={250n} receivedMinor={497_380n}
          steps={[{ kind: "provider_fee", label: "Provider fee (0.5%)", amountMinor: -2_500n }, { kind: "network_fee", label: "Network fee", amountMinor: -100n }]} />
      </section>
      <section style={{ margin: "24px 0" }}>
        <h3>Outside tolerance</h3>
        <CostWaterfall currency="USD" decimals={2} invoiceMinor={500_000n} toleranceMinor={250n} receivedMinor={497_000n}
          steps={[{ kind: "provider_fee", label: "Provider fee (0.5%)", amountMinor: -2_500n }]} />
      </section>
      <h2>Hash pill</h2>
      <p>Illustrative hashes. Copy, block-explorer link, token and network badge, and any warning in words.</p>
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 12 }}>
        <li><HashPill value={EX_TX} network="tron" token="USDT" expectedNetwork="tron" contractCheck="canonical" /></li>
        <li><HashPill value={EX_TX} network="ethereum" token="USDT" expectedNetwork="tron" contractCheck="canonical" /></li>
        <li><HashPill value={EX_TX} network="tron" token="USDT" contractCheck="unchecked" /></li>
      </ul>
      <h2>Safety alerts</h2>
      <p>Calm, evidenced, and never resolved automatically. Illustrative values.</p>
      <div style={{ display: "grid", gap: 16 }}>
        <SafetyAlert kind="counterfeit_token" network="ethereum" token="USDT" evidence={[{ label: "Transaction", value: EX_TX }]} />
        <SafetyAlert kind="address_poisoning" network="tron" lookalike={EX_LOOKALIKE} known={EX_KNOWN} evidence={[]} />
        <SafetyAlert kind="wrong_network" network="ethereum" expectedNetwork="tron" evidence={[{ label: "Transaction", value: EX_TX }]} />
        <SafetyAlert kind="frozen_address" network="tron" token="USDT" address={EX_LOOKALIKE} evidence={[]} />
        <SafetyAlert kind="freeze_unchecked" network="tron" token="USDT" unchecked={[EX_KNOWN]} evidence={[{ label: "Transaction", value: EX_TX }]} />
      </div>
      <h2>Completeness meter</h2>
      <p>Answers &ldquo;can I close this month?&rdquo; Illustrative counts; every count is a link on the Close screen.</p>
      <div style={{ display: "grid", gap: 24 }}>
        <CompletenessMeter matchedBySystem={1300} approvedByPerson={112} open={64} missingData={24} hrefs={{ open: "#", missing: "#" }} />
        <CompletenessMeter matchedBySystem={1388} approvedByPerson={112} open={0} missingData={0} />
        <CompletenessMeter matchedBySystem={0} approvedByPerson={0} open={0} missingData={0} />
      </div>
      <h2>Fix preview</h2>
      <p>The exact journal lines a suggested fix would produce. Illustrative amounts and accounts; nothing is posted.</p>
      <div style={{ display: "grid", gap: 24 }}>
        <FixPreview title="Record 12.40 as bank fee" currency="USD" decimals={2} entryDate="2026-11-30" postingEnabled={false} pendingSignOff
          lines={[{ side: "debit", account: "Bank fees (6050)", amountMinor: 1_240n }, { side: "credit", account: "Accounts receivable", amountMinor: 1_240n }]} />
        <FixPreview title="Leave open" currency="USD" decimals={2} entryDate={null} postingEnabled={false} lines={[]} />
      </div>
    </main>
  );
}
