/**
 * v3 Step 5 (master prompt §3 WOW 3): the cost waterfall. Invoice amount → provider fee → network fee → FX → received,
 * with the residual exact and signed and the tolerance band stated. Exact integer minor units; never floating point.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { waterfallModel } from "../src/components/ui/waterfall";
import { CostWaterfall } from "../src/components/ui/CostWaterfall";

const base = { currency: "USD", decimals: 2, invoiceMinor: 500_000n, toleranceMinor: 250n };

describe("waterfallModel", () => {
  it("exact payment: residual 0, inside tolerance", () => {
    const m = waterfallModel({ ...base, steps: [], receivedMinor: 500_000n });
    expect(m.residualMinor).toBe(0n);
    expect(m.residual).toBe("0.00");
    expect(m.withinTolerance).toBe(true);
    expect(m.sentence).toBe("Received exactly what was expected.");
  });

  it("walks invoice → fees → FX to the expected amount and signs the residual", () => {
    const m = waterfallModel({
      ...base,
      steps: [
        { kind: "provider_fee", label: "Provider fee (0.5%)", amountMinor: -2_500n },
        { kind: "network_fee", label: "Network fee", amountMinor: -100n },
        { kind: "fx", label: "FX at 1.3412 (provider rate, 02 Nov 10:14 UTC)", amountMinor: 12n },
      ],
      receivedMinor: 497_000n,
    });
    expect(m.rows.map((r) => r.running)).toEqual(["5000.00", "4975.00", "4974.00", "4974.12", "4970.00"]);
    expect(m.expected).toBe("4974.12");
    expect(m.residualMinor).toBe(-412n);
    expect(m.residual).toBe("-4.12");
    expect(m.withinTolerance).toBe(false);
    expect(m.sentence).toBe("Received 4.12 USD less than expected, outside the ±2.50 USD tolerance.");
  });

  it("overpayment is positive and says more", () => {
    const m = waterfallModel({ ...base, steps: [], receivedMinor: 500_100n });
    expect(m.residual).toBe("+1.00");
    expect(m.withinTolerance).toBe(true);
    expect(m.sentence).toBe("Received 1.00 USD more than expected, inside the ±2.50 USD tolerance.");
  });

  it("is exact on six-decimal token amounts (no floating point)", () => {
    const m = waterfallModel({ currency: "USDT", decimals: 6, invoiceMinor: 1_000_000_000_001n, toleranceMinor: 0n, steps: [], receivedMinor: 1_000_000_000_000n });
    expect(m.residual).toBe("-0.000001");
    expect(m.expected).toBe("1000000.000001");
  });
});

describe("CostWaterfall render", () => {
  it("shows every row, the signed residual and the sentence, with no raw colours", () => {
    const html = renderToStaticMarkup(h(CostWaterfall, { ...base, steps: [{ kind: "provider_fee", label: "Provider fee", amountMinor: -2_500n }], receivedMinor: 497_000n }));
    for (const t of ["Invoice amount", "Provider fee", "Expected", "Received", "Difference", "-5.00", "outside the ±2.50 USD tolerance"]) expect(html).toContain(t);
    expect(html).toContain("4,975.00");
    expect(html).toContain("4,970.00");
    // W3 part 2: one bar per row (decoration, hidden from assistive tech), residual hatched outside the band
    expect(html).toContain('data-bar="residual-out"');
    expect(html.match(/aria-hidden="true"/g)?.length).toBe(5); // invoice, step, expected, received, residual
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

describe("components page", () => {
  it("shows a waterfall inside and outside tolerance", async () => {
    const { default: Page } = await import("../src/app/components/page");
    const html = renderToStaticMarkup(h(Page));
    expect(html).toContain("inside the ±2.50 USD tolerance");
    expect(html).toContain("outside the ±2.50 USD tolerance");
  });
});

describe("grouped", () => {
  it("groups the integer part only, keeping sign and decimals exact", async () => {
    const { grouped } = await import("../src/components/ui/CostWaterfall");
    expect(grouped("-12345.60")).toBe("-12,345.60");
    expect(grouped("+1000000.000001")).toBe("+1,000,000.000001");
    expect(grouped("999.99")).toBe("999.99");
    expect(grouped("0.00")).toBe("0.00");
  });
});

describe("CostWaterfall order", () => {
  it("reads invoice → steps → expected → received → difference", () => {
    const html = renderToStaticMarkup(h(CostWaterfall, { ...base, steps: [], receivedMinor: 500_000n }));
    const kinds = [...html.matchAll(/data-kind="([a-z_]+)"/g)].map((x) => x[1]);
    expect(kinds).toEqual(["invoice", "expected", "received", "residual"]);
  });
});
