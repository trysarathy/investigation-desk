import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { WORKSPACE_DAYS, workspaceData } from "@/lib/clearline/demo/workspace";
import { reconcile } from "@/lib/clearline/merchant";
import { ALLOWED_REAL_CONTRACTS, USDC_BASE_CONTRACT, USDC_SOLANA_CONTRACT, computeTruth, eip55Valid, monthWorld, scoreRun, solanaAddressValid, transferKey, tronChecksumValid } from "@/lib/clearline/synthetic";
import { isDuplicatePayment } from "@/lib/clearline/merchant/duplicate-payment";
import { looksAlike } from "@/lib/clearline/merchant/poisoning";
import { mimickedSender, safetyAlertFromMatch } from "@/lib/clearline/merchant/safety-alert";
import { safetyAlertModel } from "@/components/ui/safety";
import { plainJson } from "./plain";

/** v4 M4: the sales demo workspace's data. Sample data, fictional company. */
const FIRST = "2026-10-22", d = workspaceData(FIRST), runs = d.inputs.map((i) => reconcile(i)), records = runs.flatMap((r) => r.records);
const real = new Set([...ALLOWED_REAL_CONTRACTS, USDC_BASE_CONTRACT, USDC_SOLANA_CONTRACT]);
const hash = (v: unknown) => createHash("sha256").update(plainJson(v)).digest("hex");

describe("the demo workspace's data", () => {
  it("is the size the brief asks for: about 300 transfers and 200 invoices over 60 days", () => {
    expect(d.world.transfers.length).toBeGreaterThanOrEqual(270);
    expect(d.world.transfers.length).toBeLessThanOrEqual(330);
    expect(d.inputs.reduce((n, i) => n + i.invoices.length, 0)).toBe(205);
    const days = d.world.transfers.map((t) => t.timestamp.slice(0, 10)).sort();
    expect(days[0] >= FIRST).toBe(true);
    expect(Date.parse(days.at(-1)!) - Date.parse(FIRST)).toBeLessThan(WORKSPACE_DAYS * 86_400_000);
  });
  it("uses all four chains, each in earnest", () => {
    for (const n of ["ethereum", "base", "tron", "solana"]) expect(d.world.transfers.filter((t) => t.network === n && real.has(t.tokenContract)).length, n).toBeGreaterThan(30);
  });
  it("holds no address, transaction or company that could be real", () => {
    for (const t of d.world.transfers) for (const a of [t.from, t.to]) expect(t.network === "tron" ? tronChecksumValid(a) : t.network === "solana" ? solanaAddressValid(a) : eip55Valid(a), a).toBe(false);
    expect(solanaAddressValid(USDC_SOLANA_CONTRACT)).toBe(true); // the check does know a real one
    for (const c of d.world.customers) { expect(c.name).toMatch(/\(sample\)$/); expect(c.email).toMatch(/@example\.test$/); }
  });
  it("records a USD rate for both tokens on every day of the window, for each entity, and never stores one rate twice", () => {
    const keys = d.inputs.flatMap((i) => i.fxRates.map((r) => `${r.pair}|${r.source}|${r.timestamp}`));
    expect(new Set(keys).size).toBe(keys.length);
    for (const i of d.inputs) for (const pair of ["USDC/USD", "USDT/USD"]) {
      const days = new Set(i.fxRates.filter((r) => r.pair === pair).map((r) => r.timestamp.slice(0, 10)));
      for (const t of i.transfers) expect(days.has(t.timestamp.slice(0, 10)), `${i.entity.id} ${pair} ${t.timestamp}`).toBe(true);
    }
  });
  it("is the same every time, and moves with its first day", () => {
    expect(hash(workspaceData(FIRST).inputs)).toBe(hash(d.inputs));
    expect(workspaceData("2026-12-01").world.transfers.every((t) => t.timestamp >= "2026-12-01")).toBe(true);
  });
});

describe("the matching engine on it", () => {
  it("agrees with how every invoice was built: nothing wrongly attached, nothing wrongly closed", () => {
    expect(scoreRun(computeTruth(d.world), records)).toMatchObject({ falseAttachments: 0, falseAutoCloses: 0, disagreements: [] });
  });
  it("closes most invoices and leaves a believable set for a person", () => {
    const rules = new Set(records.filter((r) => !r.explanation.decision.startsWith("matched")).map((r) => r.explanation.ruleId));
    const open = records.filter((r) => !r.explanation.decision.startsWith("matched")).length;
    expect(open / records.length).toBeGreaterThan(0.05);
    expect(open / records.length).toBeLessThan(0.2);
    for (const rule of ["M4.tolerance.underpayment_beyond_band", "M4.tolerance.overpayment_beyond_band", "M1.identity.lookalike_token", "M2.reference.no_chain_transfer", "M1.finality.pending"]) expect(rules, rule).toContain(rule);
    expect(runs.reduce((n, r) => n + r.transferFindings.length, 0)).toBeGreaterThanOrEqual(10); // payments nobody has identified
  });
  it("shows a customer who paid the same invoice twice as a duplicate payment (B106, B107)", () => {
    const ids = new Set(d.world.orders.filter((o) => o.design.scenario === "duplicate_payment").map((o) => o.orderId));
    expect(ids.size).toBeGreaterThanOrEqual(1);
    for (const r of records.filter((x) => ids.has(x.orderId))) {
      expect(r.explanation.ruleId).toBe("M4.tolerance.overpayment_beyond_band");
      const transfers = r.chain.transfers.map((t) => ({ network: t.network, tokenContract: t.tokenContract, amountBaseUnits: String(t.amountBaseUnits) }));
      const recs = r.provider.records.map((p) => ({ creditedMinor: String(p.creditedMinor), receivedBaseUnits: String(p.receivedBaseUnits) }));
      expect(transfers).toHaveLength(2);
      // one copy alone pays the invoice to the cent, so it holds even with no tolerance at all
      expect(isDuplicatePayment({ ruleId: r.explanation.ruleId, ledger: r.ledger as never, transfers, records: recs }, 0n), r.orderId).toBe(true);
    }
  });
  it("shows a dust transfer from a look-alike of the customer's wallet as address poisoning (B270)", () => {
    const poisoned = d.world.transferMeta.filter((m) => m.extra === "poisoned_deposit");
    expect(poisoned.length).toBeGreaterThanOrEqual(1);
    const findings = runs.flatMap((r) => r.transferFindings);
    for (const m of poisoned) {
      const t = d.world.transfers.find((x) => transferKey(x) === m.key)!;
      const order = d.world.orders.find((o) => o.orderId === m.coincidesWithOrderId)!;
      const real = d.world.transfers.find((x) => transferKey(x) === order.design.transferKeys[0])!;
      // to the invoice's own deposit address, from an address that matches the payer only at both ends, moving dust only
      expect(t.to).toBe(real.to);
      expect(t.from).not.toBe(real.from);
      expect(looksAlike(t.network, t.from, real.from)).toBe(true);
      expect(t.amountBaseUnits > 0n && t.amountBaseUnits <= 10_000n).toBe(true);
      const f = findings.find((x) => x.transfer.txHash === t.txHash)!;
      expect(f).toMatchObject({ ruleId: "M1.identity.address_poisoning", kind: "exception" });
      expect(safetyAlertFromMatch(f.ruleId, { network: t.network, symbol: "USDT", tokenContract: t.tokenContract, txHash: t.txHash, from: t.from, to: t.to })?.kind).toBe("address_poisoning");
      // B271: the alert names the real payer it imitates, found from the workspace's own transfers alone
      const known = mimickedSender(t, d.world.transfers, d.inputs[0].policy.senderFeeBoundBaseUnits);
      expect(known).toBe(real.from);
      const alert = safetyAlertModel(safetyAlertFromMatch(f.ruleId, { network: t.network, symbol: "USDT", tokenContract: t.tokenContract, txHash: t.txHash, from: t.from, to: t.to }, null, { lookalike: t.from, known: known! })!);
      expect(alert.evidence.slice(0, 2)).toEqual([{ label: "Look-alike address", value: t.from }, { label: "Known address", value: real.from }]);
      expect(alert.sentence).toContain("your known address");
      // the real payment still pays its invoice
      expect(records.find((r) => r.orderId === order.orderId)!.explanation.decision.startsWith("matched")).toBe(true);
    }
  });
  it("does not call a two-minute-old Base payment final", () => {
    const base = d.inputs[0].networks.find((n) => n.network === "base")!;
    expect(base).toMatchObject({ enabled: true, confirmationsRequired: 6_000 });
  });
});

it("the older synthetic month still has only its own two networks", () => {
  const w = monthWorld();
  expect(w.networks.filter((n) => n.enabled).map((n) => n.network).sort()).toEqual(["ethereum", "tron"]);
  expect(new Set(w.tokens.map((t) => t.network))).toEqual(new Set(["tron", "ethereum"]));
});
