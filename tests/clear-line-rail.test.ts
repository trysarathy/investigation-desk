/**
 * v3 Step 5 (master prompt §8): the clear line. Five evidence nodes on one line: solid azure = proven, dashed slate =
 * provider claim only, hollow ring = pending (says what it waits for), crimson break = missing. State is never carried
 * by colour alone: every node has a glyph and words, and the whole rail has one plain-English summary.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RAIL_STAGES, railModel, type RailInput } from "../src/components/ui/rail";
import { EvidenceRail, MiniRail } from "../src/components/ui/EvidenceRail";

const all = (state: RailInput[number]["state"]): RailInput => RAIL_STAGES.map((s) => ({ stage: s.id, state }));

describe("railModel", () => {
  it("has the five stages in order", () => {
    expect(RAIL_STAGES.map((s) => s.label)).toEqual(["Invoice", "Provider record", "On-chain transfer", "Settlement batch", "Bank credit"]);
  });

  it("all proven: solid azure segments and a short summary", () => {
    const m = railModel(all("proven"));
    expect(m.segments.map((s) => s.style)).toEqual(["solid", "solid", "solid", "solid"]);
    expect(m.summary).toBe("Clear line: all 5 steps proven.");
  });

  it("each state has its own glyph and words (never colour alone)", () => {
    const m = railModel([
      { stage: "invoice", state: "proven" },
      { stage: "provider", state: "claimed" },
      { stage: "chain", state: "proven" },
      { stage: "settlement", state: "pending", waitingFor: "the provider's settlement report" },
      { stage: "bank", state: "missing" },
    ]);
    expect(m.nodes.map((n) => n.glyph)).toEqual(["check", "question", "check", "ring", "cross"]);
    expect(m.nodes[1].words).toBe("Provider claim only");
    expect(m.nodes[3].words).toBe("Pending: waiting for the provider's settlement report");
    expect(m.nodes[4].words).toBe("Missing");
    expect(new Set(m.nodes.map((n) => n.glyph)).size).toBe(4);
    // segment into a claim is dashed, into a pending node dashed, into or out of a missing node a break
    expect(m.segments.map((s) => s.style)).toEqual(["dashed", "dashed", "dashed", "break"]);
    expect(m.summary).toBe("Clear line: 2 of 5 steps proven. Provider record is a provider claim only. Settlement batch is pending. Bank credit is missing.");
  });

  it("a pending node without a reason still says it is waiting", () => {
    expect(railModel([{ stage: "chain", state: "pending" }]).nodes.find((n) => n.stage === "chain")!.words).toBe("Pending");
  });

  it("stages not given are missing, never assumed proven", () => {
    const m = railModel([{ stage: "invoice", state: "proven" }]);
    expect(m.nodes.filter((n) => n.state === "missing").length).toBe(4);
  });
});

describe("EvidenceRail / MiniRail render", () => {
  const input: RailInput = [
    { stage: "invoice", state: "proven" }, { stage: "provider", state: "claimed" }, { stage: "chain", state: "proven" },
    { stage: "settlement", state: "pending", waitingFor: "the settlement report" }, { stage: "bank", state: "missing" },
  ];
  it("the full rail names every stage and its state in text", () => {
    const html = renderToStaticMarkup(h(EvidenceRail, { nodes: input }));
    for (const s of RAIL_STAGES) expect(html).toContain(s.label);
    expect(html).toContain("Provider claim only");
    expect(html).toContain("Pending: waiting for the settlement report");
    // A real list (B34): each stage is read with its words; role="img" on an <ol> broke the list for screen readers (axe).
    expect(html).toContain('<ol aria-label="Clear line"');
    expect(html).not.toContain('role="img"');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/); // colours come from tokens only
  });
  it("the mini rail is five marks with the summary as its accessible name", () => {
    const html = renderToStaticMarkup(h(MiniRail, { nodes: input }));
    expect(html).toContain(`aria-label="${railModel(input).summary}"`);
    expect((html.match(/data-rail-node/g) ?? []).length).toBe(5);
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

describe("components page", () => {
  it("renders every rail state", async () => {
    const { default: Page } = await import("../src/app/components/page");
    const html = renderToStaticMarkup(h(Page));
    for (const s of ["proven", "claimed", "pending", "missing"]) expect(html, s).toContain(`data-rail-node="${s}"`);
    expect(html).toContain("Illustrative states, no customer data.");
  });
});
