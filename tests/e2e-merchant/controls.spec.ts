import { expect, test } from "@playwright/test";
import { settled, signIn } from "./helpers";
import { MERCHANT_PAGES, reconciledDemo } from "./setup";

/*
 * v3 §8 (D2): no native, unstyled control is left on /control/merchant. On every merchant page, as an Admin (who sees
 * the most forms), every visible text input, select, textarea and button has the design's 1 px border and a radius;
 * none is left with the browser's default 2 px inset/outset border or square corners.
 * CLEARLINE_CONTROLS_SHOTS=<dir> saves the settings page at the current viewport for the PR.
 */
test("every visible control on every merchant page is styled (§8)", async ({ page }, info) => {
  test.setTimeout(300_000);
  await reconciledDemo(page, info);
  await signIn(page, "admin@straits-demo.example", info);
  for (const path of MERCHANT_PAGES) {
    await page.goto(path);
    await settled(page);
    const bare = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main input, main select, main textarea, main button")]
      .filter((e) => e.offsetParent !== null && !["checkbox", "radio", "hidden", "file"].includes((e as HTMLInputElement).type))
      .map((e) => ({ e, cs: getComputedStyle(e) }))
      .filter(({ cs }) => cs.borderTopStyle === "inset" || cs.borderTopStyle === "outset" || (cs.borderTopStyle !== "none" && cs.borderTopLeftRadius === "0px"))
      .map(({ e, cs }) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""} "${(e.textContent ?? "").trim().slice(0, 30)}" border ${cs.borderTopWidth} ${cs.borderTopStyle} radius ${cs.borderTopLeftRadius}`));
    expect(bare, `unstyled controls on ${path}`).toEqual([]);
  }
  const shots = process.env.CLEARLINE_CONTROLS_SHOTS;
  if (shots) {
    for (const theme of ["light", "dark"] as const) {
      await page.context().addCookies([{ name: "clearline_theme", value: theme, url: new URL(page.url()).origin }]);
      await page.goto("/control/merchant/settings?tab=rules");
      await settled(page);
      await page.screenshot({ path: `${shots}/controls-${info.project.name === "mobile" ? 390 : 1440}-${theme}.png` });
    }
  }
});
