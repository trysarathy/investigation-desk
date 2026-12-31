import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B343 (mockup 04-reconciliation-dark: "Unknown · 0x5c1d…a903" whole in Unmatched payments): in the demo workspace at
 * 1440 px every unknown sender on the first screen reads "Unknown ·" and its short address whole, with Amount still in
 * the card. Both themes and the phone: axe clean, no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Reconciliation: an unknown sender reads whole at 1440 px", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  const card = page.getByTestId("unmatched-payments");
  await expect(card.getByTestId("wb-payment").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    if (size === 1440) {
      const cut = await card.evaluate((c) => [...c.querySelectorAll("tbody tr")].slice(0, 12).flatMap((tr) => {
        const who = tr.querySelector("th span[title]");
        if (!who || !who.textContent?.startsWith("Unknown")) return [];
        return [...who.children].filter((x) => x.scrollWidth > x.clientWidth).map(() => who.textContent);
      }));
      expect(cut, `every unknown sender whole (${theme})`).toEqual([]);
      const edge = await card.evaluate((c) => c.getBoundingClientRect().right);
      const amount = card.getByRole("columnheader", { name: /^Amount/ });
      const b = (await amount.boundingBox())!;
      expect(b.x + b.width, `Amount inside the card (${theme})`).toBeLessThanOrEqual(edge + 0.5);
    }
    await expectNoAxeViolations(page, `demo reconciliation senders, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation senders, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-reconciliation-sender-${theme}.png` });
  }
});
