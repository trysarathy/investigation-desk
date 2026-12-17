/**
 * Platform plan E4: the public /security page and docs/SECURITY.md. Public on a Control deployment (no sign-in), says
 * how to report a vulnerability, says plainly what is not in place, and makes no certification claim.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { deploymentGate, isControlPage, LEGAL_PAGE_PATHS, middleware, PUBLIC_PAGE_PATHS } from "@/middleware";
import { SECURITY_CONTACT, SECURITY_PATH } from "@/lib/clearline/legal";
import SecurityPage, { metadata } from "@/app/(legal)/security/page";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const page = () => renderToStaticMarkup(h(SecurityPage));

describe("/security: what it says", () => {
  it("has a way to report a vulnerability, by email", () => {
    expect(page()).toContain(`<a href="mailto:${SECURITY_CONTACT}">${SECURITY_CONTACT}</a>`);
    expect(text(page())).toMatch(/Report a vulnerability/);
  });

  it("says plainly what is not in place, and claims no certification", () => {
    const t = text(page());
    const notYet = text(page().split('data-testid="security-not-yet"')[1].split("</ul>")[0]);
    for (const w of ["No SOC 2 report", "No independent penetration test", "No single sign-on", "No bug bounty"]) expect(notYet).toContain(w);
    expect(t).not.toMatch(/SOC ?2 (compliant|certified|type (I|II|1|2) report)/i);
    expect(t).not.toMatch(/\b(certified|bank-grade|military-grade|unhackable|100% secure)\b/i);
    expect(t).toMatch(/Clearline is a pilot/);
    expect(String(metadata.title)).toBe("Security · Clearline");
  });

  it("each control it names is backed by a row in docs/SECURITY.md", () => {
    const doc = readFileSync("docs/SECURITY.md", "utf8");
    for (const w of ["second factor", "8 hours", "row-level security", "Auditors read-only", "preparer cannot approve", "Hash-chained audit log", "Signed evidence", "Not in place yet"]) expect(doc).toContain(w);
    expect(doc).toContain(SECURITY_CONTACT);
  });
});

describe("/security: public on a Control deployment only", () => {
  const pilot = { CLEARLINE_CONTROL_PILOT: "1" };
  it("the pilot gate serves it without sign-in; other deployments answer 404; lookalikes stay refused", () => {
    expect(PUBLIC_PAGE_PATHS).toEqual([...LEGAL_PAGE_PATHS, SECURITY_PATH]);
    expect(deploymentGate(SECURITY_PATH, null, pilot)).toEqual({ action: "next", consoleShell: true });
    for (const p of ["/security/", "/securityx", "/security.txt"]) expect(deploymentGate(p, null, pilot)).toEqual({ action: "not_found", noStore: true });
    for (const env of [{}, { CLEARLINE_CUSTOMER_PREVIEW: "1" }, { CLEARLINE_FUNDING_ONLY: "1" }]) expect(deploymentGate(SECURITY_PATH, null, env)).toEqual({ action: "not_found", noStore: true });
  });

  it("no redirect to sign-in; the Control theme and the CSP apply", () => {
    const saved = process.env.CLEARLINE_CONTROL_PILOT;
    process.env.CLEARLINE_CONTROL_PILOT = "1";
    try {
      expect(isControlPage(SECURITY_PATH)).toBe(false);
      const res = middleware(new NextRequest(`http://127.0.0.1:3000${SECURITY_PATH}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-request-x-clearline-control-theme")).toBe("1");
      expect(res.headers.get("content-security-policy")).toMatch(/script-src 'self' 'nonce-/);
    } finally { if (saved === undefined) delete process.env.CLEARLINE_CONTROL_PILOT; else process.env.CLEARLINE_CONTROL_PILOT = saved; }
  });
});
