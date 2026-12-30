import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B324 (mockup 02's list style: every column whole at 1440 px, nothing cut at the card's edge): in the demo workspace,
 * Approvals > "Decided and superseded" fits the desktop card in both themes. Before B324 the Decision column (reason and
 * approval statement on one line) made the table 1,652 px in a 1,166 px card, cutting off SHA-256. Phone: no page overflow.
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Approvals: decided requests fit the card with every column whole", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/approvals");
  const sha = page.getByRole("columnheader", { name: /^SHA-256/ }).first();
  await expect(sha).toBeVisible();
  await expect(page.getByTestId("approval-closed-row").first()).toBeVisible();
  await page.waitForLoadState("load");
  const box = sha.locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    if (size === 1440) {
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `approvals (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
      const edge = await box.evaluate((el) => el.getBoundingClientRect().right);
      expect((await sha.boundingBox())!.x + (await sha.boundingBox())!.width, `SHA-256 whole (${theme})`).toBeLessThanOrEqual(edge + 0.5);
    }
    await expectNoAxeViolations(page, `demo approvals, ${theme}`);
    await expectNoOverflow(page, `demo approvals, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-approvals-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
});
