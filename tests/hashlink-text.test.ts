/**
 * B329 (mockup 02-transactions-dark: "9f3a…c21e ↗"): in the Transactions list the shortened hash itself is the
 * block-explorer link, with a small "↗" and the copy button; ink text and no link when the network has no explorer.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HashLink } from "../src/components/ui/Mono";

const TX = "9f3a7c0e" + "b".repeat(52) + "c21e";

describe("HashLink linkText", () => {
  it("the shortened hash is the explorer link, opens in a new tab, names the full hash, keeps copy", () => {
    const html = renderToStaticMarkup(h(HashLink, { value: TX, network: "tron", linkText: true }));
    const link = html.match(/<a [^>]*>.*?<\/a>/)?.[0] ?? "";
    expect(link).toMatch(/href="https:\/\/tronscan\.org\/[^"]*9f3a7c0e/);
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    // the visible text starts the accessible name (axe label-content-name-mismatch), then the full hash
    expect(link).not.toContain("aria-label");
    expect(link).toMatch(new RegExp(`>9f3a7c…c21e<span[^>]*>, transaction hash ${TX}, open in the tron block explorer \\(new tab\\)</span>`));
    expect(link).toContain("↗");
    expect(html).toContain(`aria-label="Copy transaction hash ${TX}"`);
    // one link only: no separate explorer icon
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it("a network with no known explorer: ink text, copy, no link", () => {
    const html = renderToStaticMarkup(h(HashLink, { value: TX, network: "somechain", linkText: true }));
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("↗");
    expect(html).toContain(`aria-label="Copy transaction hash ${TX}"`);
  });

  it("without linkText nothing changes: ink text, copy and a separate explorer icon", () => {
    const html = renderToStaticMarkup(h(HashLink, { value: TX, network: "tron" }));
    expect(html).toContain('title="Open in block explorer"');
    expect(html).not.toContain("↗");
  });
});
