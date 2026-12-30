/** v3: issuer freeze facts only ever lower a decision. Synthetic (fictional) data. */
import { describe, expect, it } from "vitest";
import { merchant } from "@/lib/clearline";
import { smallWorld, toReconcileInput } from "@/lib/clearline/synthetic";
import type { IssuerFreezeFact, ReconcileInput } from "@/lib/clearline/merchant/types";

const world = smallWorld();
const base = toReconcileInput(world, world.entitySpecs[0].id);
const baseline = merchant.reconcile(base);
const matchedRec = baseline.records.find((r) => r.explanation.decision === "matched" && r.chain.transfers.length > 0)!;
const t = matchedRec.chain.transfers[0];
const fact = (address: string, status: IssuerFreezeFact["status"]): IssuerFreezeFact =>
  ({ network: t.network, tokenContract: t.tokenContract, address, status, checkedAt: "2026-12-17T00:00:00Z", source: "test" });
const run = (issuerFreezes: IssuerFreezeFact[]) => merchant.reconcile({ ...base, issuerFreezes } as ReconcileInput);
const recOf = (r: ReturnType<typeof run>) => r.records.find((x) => x.orderId === matchedRec.orderId)!;
const decisions = (r: ReturnType<typeof run>) => r.records.map((x) => `${x.orderId}:${x.explanation.decision}:${x.explanation.ruleId}`);

describe("issuer freeze rule", () => {
  it("has a matched order with a transfer to test against", () => {
    expect(matchedRec).toBeDefined();
  });

  it("no facts, empty facts and not_frozen facts change nothing", () => {
    expect(decisions(run([]))).toEqual(decisions(baseline));
    expect(decisions(run([fact(t.to, "not_frozen"), fact(t.from, "not_frozen")]))).toEqual(decisions(baseline));
  });

  it("a frozen deposit address makes the order an exception (Treasury)", () => {
    const r = run([fact(t.to, "frozen")]);
    expect(recOf(r).explanation).toMatchObject({ decision: "exception", decidingStep: 1, ruleId: "M1.identity.issuer_frozen_deposit" });
    expect(recOf(r).attention?.owner).toBe("Treasury");
    expect(r.exceptions.some((e) => e.orderId === matchedRec.orderId && e.ruleId === "M1.identity.issuer_frozen_deposit")).toBe(true);
    expect(r.writeOffs.some((w) => w.orderId === matchedRec.orderId)).toBe(false);
  });

  it("a frozen sender or an unknown read holds the order for review", () => {
    expect(recOf(run([fact(t.from, "frozen")])).explanation).toMatchObject({ decision: "suggested_for_review", ruleId: "M1.identity.issuer_frozen_sender" });
    expect(recOf(run([fact(t.to, "unknown")])).explanation).toMatchObject({ decision: "suggested_for_review", ruleId: "M1.identity.issuer_freeze_unknown" });
  });

  it("frozen wins over unknown for the same address, and other orders are untouched", () => {
    const r = run([fact(t.to, "unknown"), fact(t.to, "frozen")]);
    expect(recOf(r).explanation.decision).toBe("exception");
    const others = (x: ReturnType<typeof run>) => decisions(x).filter((d) => !d.startsWith(`${matchedRec.orderId}:`));
    expect(others(r)).toEqual(others(baseline));
  });

  it("never raises a decision: an order already in exception keeps its rule, but the freeze is added to its history", () => {
    const ex = baseline.records.find((x) => x.explanation.decision === "exception" && x.chain.transfers.length > 0);
    expect(ex).toBeDefined();
    const tt = ex!.chain.transfers[0];
    const r = merchant.reconcile({ ...base, issuerFreezes: [{ network: tt.network, tokenContract: tt.tokenContract, address: tt.to, status: "frozen", checkedAt: "x", source: "t" }] } as ReconcileInput);
    const rec = r.records.find((x) => x.orderId === ex!.orderId)!;
    expect(rec.explanation.ruleId).toBe(ex!.explanation.ruleId);
    expect(rec.explanation.decision).toBe("exception");
    expect(rec.explanation.history.at(-1)).toMatchObject({ step: 1, ruleId: "M1.identity.issuer_frozen_deposit", outcome: "fail" });
    // no second exception item for the same order
    expect(r.exceptions.filter((e) => e.orderId === ex!.orderId)).toHaveLength(baseline.exceptions.filter((e) => e.orderId === ex!.orderId).length);
  });

  it("names the address whose freeze read failed, in the reason and the history (B275)", () => {
    const dep = recOf(run([fact(t.to, "unknown")]));
    expect(dep.attention?.reason).toBe(`The issuer freeze check could not be read for the deposit address ${t.to}. That is not the same as 'not frozen'.`);
    expect(dep.explanation.history.at(-1)).toMatchObject({ ruleId: "M1.identity.issuer_freeze_unknown", freezeUnread: [t.to] });
    const both = recOf(run([fact(t.to, "unknown"), fact(t.from, "unknown")]));
    expect(both.attention?.reason).toBe(`The issuer freeze check could not be read for the deposit address ${t.to} and the sending address ${t.from}. That is not the same as 'not frozen'.`);
    expect(both.explanation.history.at(-1)?.freezeUnread).toEqual([t.to, t.from]);
    // a frozen sender is the more specific finding and wins over an unknown deposit read
    expect(recOf(run([fact(t.to, "unknown"), fact(t.from, "frozen")])).explanation.ruleId).toBe("M1.identity.issuer_frozen_sender");
    // other rules' history entries carry no freezeUnread
    expect(recOf(run([fact(t.from, "frozen")])).explanation.history.at(-1)).not.toHaveProperty("freezeUnread");
  });
});
