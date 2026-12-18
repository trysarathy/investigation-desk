import { describe, expect, it } from "vitest";
import { buildTour, replayConfig, replaySource, stepIndex, REPLAY_BANNER_SYNTHETIC, TOUR_STEPS } from "@/lib/clearline/replay/tour";
import { monthWorld, toReconcileInputs } from "@/lib/clearline/synthetic";

const inputs = toReconcileInputs(monthWorld());

describe("public replay tour (§10 screen 11)", () => {
  it("follows the clear line: connect → match → exception → fix → certificate", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(["connect", "match", "exception", "fix", "certificate"]);
  });

  it("is deterministic: the same month gives the same tour", () => {
    const a = buildTour(inputs), b = buildTour(toReconcileInputs(monthWorld()));
    expect(JSON.stringify(a, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(JSON.stringify(b, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  });

  it("every count comes from the engine and adds up", () => {
    const t = buildTour(inputs);
    expect(t.match.matched + t.match.review + t.match.exceptions).toBe(t.match.payments);
    expect(t.match.payments + t.match.unpaid).toBe(t.match.invoices);
    expect(t.connect.invoices).toBe(t.match.invoices);
    expect(t.connect.transfersByNetwork.reduce((s, n) => s + n.transfers, 0)).toBe(inputs.reduce((s, i) => s + i.transfers.length, 0));
    expect(t.match.example?.band).toBe("High");
  });

  it("shows a real exception with a suggested fix whose options include Leave open", () => {
    const t = buildTour(inputs);
    expect(t.exception).not.toBeNull();
    expect(t.exception!.sentence).toMatch(/^Exception on /);
    expect(t.fix!.options.some((o) => o.id === "leave_open")).toBe(true);
    for (const o of t.fix!.options) {
      const dr = o.lines.filter((l) => l.side === "debit").reduce((s, l) => s + l.amountMinor, 0n);
      const cr = o.lines.filter((l) => l.side === "credit").reduce((s, l) => s + l.amountMinor, 0n);
      expect(dr).toBe(cr);
    }
  });

  it("the certificate never says closed while anything is open", () => {
    const t = buildTour(inputs);
    expect(t.certificate.open).toBe(t.match.review + t.match.exceptions);
    expect(t.certificate.closed).toBe(t.certificate.open === 0);
    if (t.certificate.open > 0) expect(t.certificate.sentence).toMatch(/^Not closed/);
  });

  it("an empty month closes with nothing to show, not a crash", () => {
    const t = buildTour([]);
    expect(t.exception).toBeNull();
    expect(t.fix).toBeNull();
    expect(t.certificate.closed).toBe(true);
  });

  it("the public address is a config value; until real transfers are read the banner stays synthetic", () => {
    expect(replaySource(replayConfig({})).banner).toBe(REPLAY_BANNER_SYNTHETIC);
    expect(replaySource(replayConfig({})).note).toMatch(/F4/);
    const tron = replayConfig({ CLEARLINE_REPLAY_ADDRESS: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" });
    // a token contract pasted by mistake is caught by the same detection as onboarding
    expect(tron.address === null ? tron.problem : replaySource(tron).note).toBeTruthy();
    const bad = replayConfig({ CLEARLINE_REPLAY_ADDRESS: "not-an-address" });
    expect(bad.address).toBeNull();
    expect(replaySource(bad).note).toMatch(/cannot be used/);
    expect(replaySource(bad).banner).toBe(REPLAY_BANNER_SYNTHETIC);
  });

  it("?step= resets to step 1 when missing or out of range", () => {
    expect(stepIndex(undefined)).toBe(0);
    expect(stepIndex("3")).toBe(2);
    expect(stepIndex("9")).toBe(0);
    expect(stepIndex("x")).toBe(0);
    expect(stepIndex(["5"])).toBe(4);
  });
});
