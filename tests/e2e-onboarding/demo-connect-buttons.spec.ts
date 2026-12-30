import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B325 (mockup 06: an action such as "Import CSV" is a bordered button in the page's ink; no underlined accent links):
 * in the demo workspace, Integrations > Change a connection shows "Open Wallets" and "Open Uploads" as bordered buttons in
 * the table's ink, still underlined on keyboard focus, in dark and light, desktop and phone (axe, no page overflow).
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Integrations: Change a connection actions are bordered buttons", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/connect");
  await page.waitForLoadState("load");
  for (const [id, name] of [["wallets", "Open Wallets"], ["files", "Open Uploads"]]) {
    const a = page.getByTestId(`connect-${id}`).getByRole("link", { name, exact: true });
    await expect(a).toBeVisible();
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      const look = await a.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { line: cs.textDecorationLine, color: cs.color, ink: getComputedStyle(el.closest("tr")!.querySelector("th")!).color, border: cs.borderTopStyle, wraps: el.getBoundingClientRect().height > 40 };
      });
      expect(look, `${name} is a bordered button in the table's ink (${theme})`).toEqual({ line: "none", color: look.ink, ink: look.ink, border: "solid", wraps: false });
    }
    await a.focus();
    expect(await a.evaluate((el) => getComputedStyle(el).textDecorationLine), `${name} underlined on keyboard focus`).toBe("underline");
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await expectNoAxeViolations(page, `demo integrations, ${theme}`);
    await expectNoOverflow(page, `demo integrations, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-connect-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
});
