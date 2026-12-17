import { describe, expect, it } from "vitest";
import { rankCandidates, FS_PARAMS, RANK_BANDS, type RankInvoice, type RankPayment } from "../../../src/lib/clearline/merchant/rank";

const pay: RankPayment = { amountMinor: 104_200n, network: "tron", from: "TKnownWallet1", at: "2026-11-05T03:00:00Z" };
const inv = (o: Partial<RankInvoice> & { orderId: string }): RankInvoice => ({
  customerId: "C1", openMinor: 104_200n, issuedAt: "2026-11-01T00:00:00Z", dueAt: "2026-11-15T00:00:00Z", expectedNetwork: "tron", ...o,
});
const wallets = new Map([["tknownwallet1", "C1"], ["totherwallet", "C2"]]);

describe("rankCandidates: Fellegi–Sunter ranking, explain only", () => {
  it("ranks the invoice that agrees on wallet, amount, date and network first, High", () => {
    const r = rankCandidates(pay, [inv({ orderId: "INV-2", customerId: "C2", openMinor: 50_000n }), inv({ orderId: "INV-1" })], wallets, 250n);
    expect(r.candidates.map((c) => c.orderId)).toEqual(["INV-1", "INV-2"]);
    expect(r.candidates[0].band).toBe("High");
    expect(r.closeCall).toBe(false);
    expect(r.sentence).toMatch(/^Best candidate INV-1 \(High\): sent from a wallet this customer has paid from before; amount within your tolerance/);
    expect(r.sentence).toMatch(/A person confirms before it closes\.$/);
  });

  it("a matching reference outweighs everything else", () => {
    const r = rankCandidates({ ...pay, reference: "inv-9", from: "TNew" }, [inv({ orderId: "INV-1" }), inv({ orderId: "INV-9", reference: "INV-9", openMinor: 1n })], wallets, 250n);
    expect(r.candidates[0].orderId).toBe("INV-9");
  });

  it("two identical-looking invoices are a close call and the sentence says nobody should pick for them", () => {
    const r = rankCandidates({ ...pay, from: "TNew" }, [inv({ orderId: "INV-1" }), inv({ orderId: "INV-2" })], wallets, 250n);
    expect(r.closeCall).toBe(true);
    expect(r.sentence).toBe("INV-1 and INV-2 are too close to call. A person decides; a reference or the customer naming the invoice would settle it.");
  });

  it("wrong network and another customer's wallet lower the evidence", () => {
    const good = rankCandidates(pay, [inv({ orderId: "A" })], wallets, 250n).candidates[0].totalBits;
    const bad = rankCandidates({ ...pay, network: "ethereum", from: "TOtherWallet" }, [inv({ orderId: "A" })], wallets, 250n).candidates[0];
    expect(bad.totalBits).toBeLessThan(good);
    expect(bad.fields.find((f) => f.field === "network")?.reason).toBe("Paid on ethereum, the invoice asked for tron.");
    expect(bad.band).toBe("Low");
  });

  it("near amounts (within 5%, outside tolerance) count less than in-tolerance amounts", () => {
    const near = rankCandidates({ ...pay, amountMinor: 100_000n }, [inv({ orderId: "A" })], wallets, 250n).candidates[0];
    expect(near.fields.find((f) => f.field === "amount")?.outcome).toBe("near");
  });

  it("no open invoices: suggests assigning or suspense", () => {
    expect(rankCandidates(pay, [inv({ orderId: "A", openMinor: 0n })], wallets, 0n).sentence).toMatch(/suspense/);
  });

  it("is deterministic regardless of input order and caps the list", () => {
    const list = Array.from({ length: 8 }, (_, i) => inv({ orderId: `I${i}`, openMinor: BigInt(100_000 + i * 1000) }));
    const a = rankCandidates(pay, list, wallets, 250n, 3);
    expect(a).toEqual(rankCandidates(pay, [...list].reverse(), wallets, 250n, 3));
    expect(a.candidates).toHaveLength(3);
  });

  it("states its hand-set parameters and band cuts (not calibrated)", () => {
    for (const p of Object.values(FS_PARAMS)) expect(p.m).toBeGreaterThan(p.u);
    expect(RANK_BANDS.High).toBeGreaterThan(RANK_BANDS.Medium);
  });
});
