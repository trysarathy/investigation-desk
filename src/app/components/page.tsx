/**
 * v3 Step 5: the components page (master prompt §8/§10, used instead of Storybook; DECISIONS B12). Every state of each
 * design-system component, rendered from the same code the screens use. Illustrative states only: no customer data.
 */
import type { Metadata } from "next";
import { CostWaterfall, EvidenceRail, MiniRail, RAIL_STAGES, type RailInput } from "@/components/ui";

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
    </main>
  );
}
