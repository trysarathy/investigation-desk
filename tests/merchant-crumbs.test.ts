import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * B410 (v4 M3b): every approved mockup (01-07) puts a quiet crumb line, "<sidebar section> / <page>", above the
 * title. Transactions, Reconciliation, Exceptions, Wallets and Developers had it (B222); the other main sidebar pages
 * (Invoices, Journal, Reports, Integrations) started straight with the title, and Settings said only "Setup". Each page's own source must carry its
 * crumb, in the shared `.crumb` style, before its h1.
 */
const CRUMBS: [page: string, crumb: string][] = [
  ["payments", "Workspace / Transactions"],
  ["invoices", "Workspace / Invoices"],
  ["reconciliation", "Workspace / Reconciliation"],
  ["exceptions", "Workspace / Exceptions"],
  ["journal", "Accounting / Journal"],
  ["reports", "Accounting / Reports"],
  ["connect", "Accounting / Integrations"],
  ["wallets", "Setup / Wallets"],
  ["developers", "Setup / Developers"],
  ["settings", "Setup / Settings"],
];

describe("sidebar pages say where they are, as the mockups", () => {
  for (const [page, crumb] of CRUMBS) {
    it(`${page}: "${crumb}" above the title`, () => {
      const src = readFileSync(join(__dirname, "..", "src", "app", "control", "merchant", page, "page.tsx"), "utf8");
      const at = src.search(new RegExp(`<p className=\\{o\\.crumb\\}[^>]*>${crumb.replace(/[/]/g, "\\/")}</p>`));
      expect(at, `${page} has the crumb "${crumb}"`).toBeGreaterThan(-1);
      expect(src.indexOf("<h1", at), "the crumb comes before the title").toBeGreaterThan(at);
    });
  }
});
