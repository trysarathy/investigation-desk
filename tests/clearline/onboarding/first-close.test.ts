import { describe, expect, it } from "vitest";
import { firstCloseEventText, firstCloseRun, type FirstCloseEvent } from "@/lib/clearline/onboarding/first-close";
import { reconcile } from "@/lib/clearline/merchant/reconcile";
import { smallWorld, toReconcileInputs } from "@/lib/clearline/synthetic";

const inputs = toReconcileInputs(smallWorld());
const events = [...firstCloseRun(inputs)];

describe("first close run (WOW 1 live progress)", () => {
  it("reads, finds, matches each entity in order, then ends with one done", () => {
    const stages = events.map((e) => e.stage);
    expect(stages[stages.length - 1]).toBe("done");
    expect(stages.filter((s) => s === "done")).toHaveLength(1);
    const firstFound = stages.indexOf("found_invoices");
    expect(stages.slice(0, firstFound).every((s) => s === "reading_transfers")).toBe(true);
    const matching = events.filter((e): e is Extract<FirstCloseEvent, { stage: "matching" }> => e.stage === "matching");
    expect(matching.map((m) => m.done)).toEqual(inputs.map((_, i) => i + 1));
    expect(matching.every((m) => m.of === inputs.length)).toBe(true);
  });

  it("every count is taken from the data, not invented", () => {
    const reading = events.filter((e): e is Extract<FirstCloseEvent, { stage: "reading_transfers" }> => e.stage === "reading_transfers");
    const total = inputs.reduce((s, i) => s + i.transfers.length, 0);
    expect(reading.reduce((s, r) => s + r.transfers, 0)).toBe(total);
    const done = events[events.length - 1] as Extract<FirstCloseEvent, { stage: "done" }>;
    expect(done.summary.invoices).toBe(inputs.reduce((s, i) => s + i.invoices.length, 0));
    expect(done.summary.transfers).toBe(total);
    let matched = 0, review = 0, exceptions = 0;
    for (const i of inputs) for (const r of reconcile(i).records) {
      const d = r.explanation.decision;
      if (d === "matched" || d === "matched_with_difference") matched++; else if (d === "suggested_for_review") review++; else exceptions++;
    }
    expect(done.summary).toMatchObject({ matched, review, exceptions });
    expect(done.summary.matchedPctTenths).toBe(Math.floor((matched * 1000) / done.summary.invoices));
  });

  it("is deterministic", () => {
    expect(JSON.stringify([...firstCloseRun(inputs)])).toBe(JSON.stringify(events));
  });

  it("never reads 100.0% with anything open", () => {
    const s = { invoices: 1000, transfers: 0, matched: 999, review: 1, exceptions: 0, elapsedMs: 0, matchedPctTenths: Math.floor((999 * 1000) / 1000) };
    expect(firstCloseEventText({ stage: "done", summary: s })).toContain("(99.9%)");
  });

  it("an empty run says so plainly and does not divide by zero", () => {
    const out = [...firstCloseRun([])];
    expect(out.map((e) => e.stage)).toEqual(["found_invoices", "done"]);
    expect(firstCloseEventText(out[1])).toBe("Done: 0 of 0 invoices matched (0.0%), 0 for review, 0 exceptions.");
  });

  it("each event has one plain sentence", () => {
    expect(firstCloseEventText({ stage: "reading_transfers", network: "tron", transfers: 1212 })).toBe("Read 1,212 stablecoin transfers on Tron.");
    expect(firstCloseEventText({ stage: "reading_transfers", network: "polygon", transfers: 4 })).toBe("Read 4 stablecoin transfers on Polygon.");
    expect(firstCloseEventText({ stage: "found_invoices", invoices: 418, entities: 1 })).toBe("Found 418 invoices across 1 company.");
    expect(firstCloseEventText({ stage: "matching", entity: "Example Co", done: 2, of: 3 })).toBe("Matched payments to invoices for Example Co (2 of 3).");
  });

  it("reports elapsed time from the injected clock only", () => {
    let t = 1000;
    const done = [...firstCloseRun(inputs, () => (t += 5))].pop() as Extract<FirstCloseEvent, { stage: "done" }>;
    expect(done.summary.elapsedMs).toBe(5);
  });
});
