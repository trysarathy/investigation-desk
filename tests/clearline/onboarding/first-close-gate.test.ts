/**
 * Step 12 finding: on the customer preview (CLEARLINE_CUSTOMER_PREVIEW=1) the First close page was served but its demo
 * endpoint answered 404, so "Run the demo company" said "The demo could not start (HTTP 404)". The demo endpoint reads
 * no customer data, calls no network and writes nothing, so the preview serves it (exact path only). "Run on my data"
 * makes chain reads for whoever calls it, so the public preview keeps refusing it (DECISIONS B33).
 */
import { describe, expect, it } from "vitest";
import { deploymentGate } from "../../../src/middleware";

const PREVIEW = { CLEARLINE_CUSTOMER_PREVIEW: "1" } as const;

describe("customer preview gate for First close", () => {
  it("serves the First close page and its demo endpoint", () => {
    expect(deploymentGate("/clearline/first-close", null, PREVIEW)).toMatchObject({ action: "next" });
    expect(deploymentGate("/api/clearline/first-close/demo", null, PREVIEW)).toMatchObject({ action: "next" });
  });
  it("still refuses Run on my data and lookalike paths", () => {
    expect(deploymentGate("/api/clearline/first-close/own", null, PREVIEW)).toMatchObject({ action: "not_found" });
    expect(deploymentGate("/api/clearline/first-close/demo/x", null, PREVIEW)).toMatchObject({ action: "not_found" });
    expect(deploymentGate("/api/clearline/first-close/demox", null, PREVIEW)).toMatchObject({ action: "not_found" });
  });
  it("a pilot deployment still serves only the pilot", () => {
    expect(deploymentGate("/api/clearline/first-close/demo", null, { CLEARLINE_CONTROL_PILOT: "1" })).toMatchObject({ action: "not_found" });
  });
});
