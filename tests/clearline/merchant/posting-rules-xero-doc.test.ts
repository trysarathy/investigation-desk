/**
 * Platform plan C1: docs/POSTING_RULES.md §11 says how every engine journal account is posted to Xero, and is
 * marked as a draft nobody has signed. C3 (posting) may not start until §11.9 is signed.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant/journal";

const doc = readFileSync("docs/POSTING_RULES.md", "utf8");
const s11 = doc.slice(doc.indexOf("## 11. Platform posting to Xero"));

describe("POSTING_RULES.md §11 (Xero posting, draft)", () => {
  it("exists and says plainly it is unsigned and unbuilt", () => {
    expect(doc).toContain("## 11. Platform posting to Xero");
    expect(s11.split("\n")[0]).toContain("DRAFT, PENDING SIGN-OFF. NOT BUILT. NOTHING POSTED.");
  });

  it("maps every account the engine proposes journals to", () => {
    const mapping = s11.slice(s11.indexOf("### 11.2"), s11.indexOf("### 11.3"));
    for (const name of Object.values(MERCHANT_ACCOUNTS)) expect(mapping, name).toContain(name.split(" ")[0]);
  });

  it("has the rules, the sign-off table with nothing ticked, and the open questions", () => {
    for (const h of ["### 11.1", "### 11.3", "### 11.4", "### 11.5", "### 11.6", "### 11.7", "### 11.8", "### 11.9", "### 11.10"]) expect(s11).toContain(h);
    const signoff = s11.slice(s11.indexOf("### 11.9"), s11.indexOf("### 11.10"));
    expect(signoff).toContain("☐");
    expect(signoff).not.toContain("☑");
    for (const q of ["Q-P1", "Q-P2", "Q-P3", "Q-P4", "Q-P5", "Q-P6"]) expect(s11).toContain(q);
  });

  it("never sends money through a float and posts on the organisation's date", () => {
    expect(s11).toMatch(/decimal strings/);
    expect(s11).toMatch(/never through a float/);
    expect(s11).toMatch(/timezone/);
  });
});
