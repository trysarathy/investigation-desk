import { describe, expect, it } from "vitest";
import { UPLOAD_STEPS, broughtInLine, declinedLine, uploadSteps, type StepUpload } from "../src/lib/clearline/upload-steps";
import { FILE_TYPES } from "../src/lib/clearline/mapping";

let n = 0;
const up = (fileType: string, status: string, over: Partial<StepUpload> = {}): StepUpload => ({
  id: `u${++n}`, entityId: "NW-SG", fileType, status, originalName: `${fileType}-${n}.csv`, rows: 10, createdAt: `2026-11-${String(10 + n).padStart(2, "0")}T09:00:00.000Z`,
  broughtInAt: status === "normalised" ? `2026-11-${String(10 + n).padStart(2, "0")}T10:00:00.000Z` : null, declineReason: null, ...over,
});
const states = (uploads: StepUpload[], entity = "NW-SG") => uploadSteps(uploads, entity).map((v) => v.state);

describe("upload checklist steps", () => {
  it("lists the five steps in the required order, each an existing file type", () => {
    expect(UPLOAD_STEPS.map((s) => s.fileType)).toEqual(["orders_invoices", "provider_export", "settlement_report", "settlement_payments", "bank_statement"]);
    for (const s of UPLOAD_STEPS) expect(FILE_TYPES).toContain(s.fileType);
  });

  it("with no uploads, step 1 is next and the rest are to do", () => {
    expect(states([])).toEqual(["next", "todo", "todo", "todo", "todo"]);
  });

  it("only a brought-in (normalised) upload counts as done; the first step not done is next", () => {
    const list = [up("orders_invoices", "normalised"), up("provider_export", "confirmed"), up("settlement_report", "normalised")];
    expect(states(list)).toEqual(["done", "next", "done", "todo", "todo"]);
    const v = uploadSteps(list, "NW-SG");
    expect(v[1].inProgress?.status).toBe("confirmed");
    expect(v[1].broughtIn).toBeNull();
  });

  it("is per entity", () => {
    const list = [up("orders_invoices", "normalised", { entityId: "NW-UK" })];
    expect(states(list, "NW-SG")[0]).toBe("next");
    expect(states(list, "NW-UK")[0]).toBe("done");
  });

  it("a declined latest upload is reported, and a step brought in earlier stays done", () => {
    const list = [up("orders_invoices", "normalised"), up("orders_invoices", "rejected", { declineReason: "Wrong month" })];
    const [first] = uploadSteps(list, "NW-SG");
    expect(first.state).toBe("done");
    expect(first.declined?.declineReason).toBe("Wrong month");
    expect(declinedLine(first.declined!)).toMatch(/was declined: Wrong month\. Upload a corrected file\.$/);
    const [only] = uploadSteps([up("provider_export", "rejected")], "NW-SG").slice(1);
    expect(only.state).toBe("todo");
    expect(declinedLine(only.declined!)).toMatch(/was declined\. Upload a corrected file\.$/);
  });

  it("a newer upload after a declined one clears the problem; deleted uploads are ignored", () => {
    const list = [up("bank_statement", "rejected"), up("bank_statement", "stored"), up("provider_export", "deleted")];
    const v = uploadSteps(list, "NW-SG");
    expect(v[4].declined).toBeNull();
    expect(v[4].inProgress?.status).toBe("stored");
    expect(v[1].inProgress).toBeNull();
  });

  it("shows the most recent brought-in file with its rows and date", () => {
    const list = [up("orders_invoices", "normalised", { originalName: "old.csv" }), up("orders_invoices", "normalised", { originalName: "orders-nov.csv", rows: 1204, broughtInAt: "2026-11-30T08:00:00.000Z" })];
    expect(broughtInLine(uploadSteps(list, "NW-SG")[0].broughtIn!)).toBe("Brought in · orders-nov.csv · 1,204 rows · 2026-11-30");
    expect(broughtInLine(up("x", "normalised", { originalName: "a.csv", rows: 1, broughtInAt: null, createdAt: "2026-10-01T00:00:00Z" }))).toBe("Brought in · a.csv · 1 row · 2026-10-01");
  });
});
