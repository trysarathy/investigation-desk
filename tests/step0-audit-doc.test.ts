import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// docs/STEP0_AUDIT.md cites code as `path:line`. This keeps the citations honest:
// every full path it names must exist, and every cited line must be inside the file.
// docs/PLAN_30_DAY.md must keep its end milestone and its approval markers.
const root = join(__dirname, "..");
const audit = readFileSync(join(root, "docs", "STEP0_AUDIT.md"), "utf8");
const plan = readFileSync(join(root, "docs", "PLAN_30_DAY.md"), "utf8");

const cited = [...audit.matchAll(/`((?:src|drizzle|tests|scripts|docs|ops|\.github)\/[^`\s:]+?)(?::(\d+))?(?:[-,][\d,-]+)?`/g)]
  .map((m) => ({ path: m[1].replace(/\/\*$/, ""), line: m[2] ? Number(m[2]) : undefined }))
  .filter((c) => !/[*{}]/.test(c.path));

// Paths the audit cites as missing on purpose (the /verify link has no page behind it).
const CITED_AS_MISSING = new Set(["src/app/verify"]);

describe("STEP0_AUDIT.md citations", () => {
  it("cites a meaningful number of files", () => {
    expect(cited.length).toBeGreaterThan(40);
  });

  it.each(cited.map((c) => [`${c.path}${c.line ? `:${c.line}` : ""}`, c] as const))("%s exists", (_, c) => {
    const full = join(root, c.path);
    expect(existsSync(full), c.path).toBe(!CITED_AS_MISSING.has(c.path));
    if (CITED_AS_MISSING.has(c.path)) return;
    if (c.line !== undefined && !c.path.endsWith("/")) {
      const lines = readFileSync(full, "utf8").split("\n").length;
      expect(c.line, `${c.path} has ${lines} lines`).toBeLessThanOrEqual(lines);
    }
  });

  it("labels claims and flags regulation for a professional", () => {
    expect(audit).toMatch(/\*\*VERIFIED\*\*/);
    expect(audit).toMatch(/ASSUMPTION/);
    expect(audit).toContain("[LAWYER]");
  });
});

describe("PLAN_30_DAY.md", () => {
  it("ends in a deterministic, accessible demo and a pilot-ready build", () => {
    expect(plan).toMatch(/Deterministic, accessible demo\./);
    expect(plan).toMatch(/Pilot-ready build\./);
  });

  it("keeps matching changes behind approval and merges with the founder", () => {
    expect(plan).toContain("[APPROVAL]");
    expect(plan).toMatch(/The founder merges/);
    expect(plan).toMatch(/Nothing in this plan lets more payments match automatically/);
  });

  it("records the founder's 16 Dec decisions and keeps job hosting open, not answered", () => {
    const section = plan.slice(plan.indexOf("## Decisions taken by the founder on 16 Dec 2026"), plan.indexOf("## Week 1"));
    for (const d of ["| D6 |", "| D7 |", "| D8 |", "| D9 |"]) expect(section).toContain(d);
    expect(section).toMatch(/D6 \| "Write a DRAFT journal in Xero" is blocked while posting is off/);
    expect(section).toMatch(/D7 \| Staging's deletion job stays as it is/);
    expect(section).toMatch(/D8 \| The sample company is built by a named service account, not by a person/);
    expect(section).toMatch(/D9 \| Job hosting stays open/);
    // the earlier "still open" questions that are now decided are no longer listed as open
    const open = section.slice(section.indexOf("Still open for the founder"));
    expect(open).not.toMatch(/DRAFT journal|purge-uploads/);
    expect(open).toMatch(/where background jobs run in production/);
  });
});
