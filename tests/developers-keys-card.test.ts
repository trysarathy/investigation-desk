import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { ApiKeysCard } from "@/components/merchant/ApiKeysCard";

const html = (total: number) => renderToStaticMarkup(createElement(ApiKeysCard, {
  working: total, total, exportCsv: createElement("a", { "data-testid": "export-api-keys-csv" }, "Export CSV"), createForm: createElement("form", { "data-testid": "the-form" }), table: createElement("table", { "data-testid": "the-table" }),
}));
const head = (h: string) => h.slice(0, h.indexOf("</div>", h.indexOf("create-key")));

describe("v4 M3b (mockup 07, B219): API keys in their own card with + Create key in its header", () => {
  it("puts the title, the count and + Create key in the card header", () => {
    const h = html(2);
    expect(h).toContain('data-testid="api-keys-card"');
    expect(head(h)).toContain('data-testid="api-keys-count">2<');
    expect(head(h)).toContain("+ Create key");
    expect(head(h)).toContain('data-testid="export-api-keys-csv"');
    expect(h).toContain('data-testid="the-form"');
    expect(h).toMatch(/role="region" aria-label="API keys table" tabindex="0"><table data-testid="the-table"/);
  });
  it("says so in plain words when there is no key, with no export and no empty table", () => {
    const h = html(0);
    expect(h).toContain("No API key yet. Create one to let another system read your Clearline data.");
    expect(h).toContain("+ Create key");
    expect(h).not.toContain("export-api-keys-csv");
    expect(h).not.toContain("the-table");
  });
  it("the page uses the card, keeps + Create key out of the page head and says Setup / Developers", () => {
    const page = readFileSync("src/app/control/merchant/developers/page.tsx", "utf8");
    expect(page).toContain("<ApiKeysCard");
    expect(page).not.toContain('data-testid="create-key"');
    expect(page).toContain("Setup / Developers");
  });
});
