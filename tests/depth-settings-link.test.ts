import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { DepthTable, DEPTH_SETTINGS_HREF } from "@/components/merchant/DepthTable";
import { SETTINGS_TABS } from "@/server/settings-view";

const rows = [{ network: "base", floor: "5 blocks", final: "The node's finalized block", enabled: true }];
const html = (settingsLink?: boolean) => renderToStaticMarkup(createElement(DepthTable, { rows, settingsLink }));

describe("v4 M3b (mockup 06, B218): the Wallets depth card links to Settings", () => {
  it("links the card header to Settings > Confirmation depths when asked (Wallets)", () => {
    const h = html(true);
    expect(h).toContain('data-testid="depth-settings-link"');
    expect(h).toContain(`href="${DEPTH_SETTINGS_HREF.replace("&", "&amp;")}"`);
    expect(h).toContain("Settings › Confirmation depths");
  });
  it("shows no link inside Settings itself (the default)", () => {
    expect(html()).not.toContain("depth-settings-link");
  });
  it("points at a tab every role may open", () => {
    const tab = new URL(DEPTH_SETTINGS_HREF, "https://x.test").searchParams.get("tab");
    expect(SETTINGS_TABS).toContain(tab);
  });
});
