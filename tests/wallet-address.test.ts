/**
 * B330 (mockup 06-wallets-dark: "TXc2rB9…1mNa ⧉ Tronscan ↗"): a wallet's address in the Wallets table shows the
 * explorer by name in words, after the copy button; HashLink's unnamed icon when the network has no named explorer.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WalletAddress } from "../src/components/merchant/wallet-address";

const TRON = "TXc2rB9" + "q".repeat(23) + "1mNa";
const BASE = "0x7a41" + "0".repeat(32) + "e09b";

describe("WalletAddress", () => {
  it("names the explorer in words, opens the address in a new tab, keeps copy, no icon", () => {
    const html = renderToStaticMarkup(h(WalletAddress, { value: TRON, network: "tron" }));
    const links = html.match(/<a [^>]*>.*?<\/a>/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toContain(`href="https://tronscan.org/#/address/${TRON}"`);
    expect(links[0]).toContain('target="_blank"');
    expect(links[0]).toContain('rel="noopener noreferrer"');
    expect(links[0]).not.toContain("aria-label");
    // the visible name starts the accessible name, then the full address
    expect(links[0]).toMatch(new RegExp(`>Tronscan<span[^>]*>, open address ${TRON} \\(new tab\\)</span>`));
    expect(links[0]).toContain("↗");
    expect(html).toContain("TXc2rB…1mNa");
    expect(html).toContain(`aria-label="Copy address ${TRON}"`);
    expect(html).not.toContain('title="Open in block explorer"');
    // the copy button comes before the explorer's name, as mockup 06
    expect(html.indexOf("Copy address")).toBeLessThan(html.indexOf(">Tronscan<"));
  });

  it("Base reads Basescan", () => {
    const html = renderToStaticMarkup(h(WalletAddress, { value: BASE, network: "base" }));
    expect(html).toContain(`href="https://basescan.org/address/${BASE}"`);
    expect(html).toContain(">Basescan<");
  });

  it("a network with no named explorer keeps the plain address and copy, no link", () => {
    const html = renderToStaticMarkup(h(WalletAddress, { value: BASE, network: "somechain" }));
    expect(html).not.toContain("<a ");
    expect(html).toContain(`aria-label="Copy address ${BASE}"`);
  });
});
