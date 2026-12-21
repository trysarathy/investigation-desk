import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChainBadge, TokenBadge, networkName } from "@/components/merchant/chain-token";

describe("chain and token marks (v4 M3b, mockup 02-transactions)", () => {
  it("names networks from the network config, and keeps an unknown id as written", () => {
    expect(networkName("tron")).toBe("TRON");
    expect(networkName("ethereum")).toBe("Ethereum");
    expect(networkName("base")).toBe("Base");
    expect(networkName("made_up")).toBe("made_up");
  });
  it("writes the name next to a decorative mark (the mark is hidden from screen readers)", () => {
    const html = renderToStaticMarkup(createElement(ChainBadge, { network: "ethereum" }));
    expect(html).toContain("Ethereum");
    expect(html).toMatch(/aria-hidden="true"[^>]*>E</);
    const tok = renderToStaticMarkup(createElement(TokenBadge, { symbol: "USDC" }));
    expect(tok).toContain("USDC");
    expect(tok).toMatch(/aria-hidden="true"[^>]*>\$</);
    expect(renderToStaticMarkup(createElement(TokenBadge, { symbol: "USDT" }))).toMatch(/aria-hidden="true"[^>]*>T</);
  });
});
