/**
 * v3 Step 5 (master prompt §10 screen 2, §8 component list): the CompletenessMeter answers "can I close this month?"
 * from counts: matched by the system, approved by a person, open, missing data. Every number is a link.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { completenessModel } from "../src/components/ui/completeness";
import { CompletenessMeter } from "../src/components/ui/CompletenessMeter";

describe("completenessModel", () => {
  it("all closed: can close, 100.0%", () => {
    const m = completenessModel({ matchedBySystem: 1400, approvedByPerson: 100, open: 0, missingData: 0 });
    expect(m.total).toBe(1500);
    expect(m.closed).toBe(1500);
    expect(m.canClose).toBe(true);
    expect(m.percentClosed).toBe("100.0%");
    expect(m.sentence).toBe("Ready to close: all 1,500 payments are matched.");
  });

  it("never shows 100% while anything is open (floors, not rounds)", () => {
    const m = completenessModel({ matchedBySystem: 9999, approvedByPerson: 0, open: 1, missingData: 0 });
    expect(m.percentClosed).toBe("99.9%");
    expect(m.canClose).toBe(false);
    expect(m.sentence).toBe("Not ready to close: 1 open.");
  });

  it("names both blockers and keeps segment widths summing to the whole", () => {
    const m = completenessModel({ matchedBySystem: 1300, approvedByPerson: 112, open: 64, missingData: 24 });
    expect(m.sentence).toBe("Not ready to close: 64 open and 24 missing data.");
    expect(m.segments.map((s) => s.key)).toEqual(["system", "person", "open", "missing"]);
    expect(m.segments.map((s) => s.count)).toEqual([1300, 112, 64, 24]);
    const sum = m.segments.reduce((a, s) => a + s.share, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
  });

  it("empty period says there is nothing to close yet, not 'ready'", () => {
    const m = completenessModel({ matchedBySystem: 0, approvedByPerson: 0, open: 0, missingData: 0 });
    expect(m.canClose).toBe(false);
    expect(m.percentClosed).toBe("–");
    expect(m.sentence).toBe("No payments loaded for this period yet.");
  });

  it("rejects negative or fractional counts", () => {
    expect(() => completenessModel({ matchedBySystem: -1, approvedByPerson: 0, open: 0, missingData: 0 })).toThrow();
    expect(() => completenessModel({ matchedBySystem: 1.5, approvedByPerson: 0, open: 0, missingData: 0 })).toThrow();
  });
});

describe("CompletenessMeter", () => {
  it("renders every count as a link with a word label (not colour alone) and the sentence; no raw colours", () => {
    const html = renderToStaticMarkup(h(CompletenessMeter, {
      matchedBySystem: 1300, approvedByPerson: 112, open: 64, missingData: 24,
      hrefs: { system: "/payments?state=system", person: "/payments?state=person", open: "/exceptions", missing: "/payments?state=missing" },
    }));
    expect(html).toContain('href="/exceptions"');
    expect(html).toContain("Matched by system");
    expect(html).toContain("Approved by a person");
    expect(html).toContain("Open");
    expect(html).toContain("Missing data");
    expect(html).toContain("1,300");
    expect(html).toContain("Not ready to close: 64 open and 24 missing data.");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgb\(/);
  });
});

describe("CompletenessMeter styles", () => {
  it("never falls back to the violet legacy approved colour (violet is reserved for sample data)", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/components/ui/completeness.module.css", import.meta.url), "utf8");
    expect(css).not.toMatch(/--cl-st-approved-fg/);
    expect(css).toMatch(/\.s-person \{ background: var\(--az-approved-bg, var\(--cl-st-matched-fg\)\)/);
  });
});
