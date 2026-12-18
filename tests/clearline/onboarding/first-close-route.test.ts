import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/clearline/first-close/demo/route";
import { readBringInStream } from "@/lib/clearline/bring-in-progress";

describe("GET /api/clearline/first-close/demo", () => {
  it("streams real progress, then a labelled fictional summary", async () => {
    const res = await GET();
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const stages: string[] = [];
    const end = await readBringInStream(res.body!, (p) => stages.push(String(p.stage)));
    expect(stages[0]).toBe("reading_transfers");
    expect(stages).toContain("found_invoices");
    expect(stages.filter((s) => s === "matching").length).toBeGreaterThan(0);
    expect(stages).not.toContain("done");
    expect(end?.status).toBe(200);
    const body = end!.body as { label: string; demo: boolean; summary: { invoices: number; matched: number } };
    expect(body.demo).toBe(true);
    expect(body.label).toMatch(/fictional/i);
    expect(body.summary.invoices).toBeGreaterThan(1000);
    expect(body.summary.matched).toBeLessThanOrEqual(body.summary.invoices);
  }, 60_000);
});
