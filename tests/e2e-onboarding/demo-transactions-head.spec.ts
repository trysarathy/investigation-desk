import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B356 (mockup 02-transactions-dark: "Workspace / Transactions", the title with its count and actions, then the status
 * tabs straight away): in the demo workspace the paragraph "Every payment with its five records kept apart…" no longer
 * sits between the title and the tabs. It stays as the heading's description for screen readers, out of sight.
 * Dark and light at 1440 px, the phone at 390 px; axe and no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Transactions: the status tabs sit right under the title, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/payments");
  await page.waitForLoadState("load");
  const heading = page.getByRole("heading", { level: 1, name: /Transactions/ });
  await expect(heading).toBeVisible();
  // the explanation is still there for screen readers, as the heading's description
  await expect(heading).toHaveAccessibleDescription(/five records kept apart/);
  const about = page.getByTestId("transactions-about");
  const aboutBox = await about.boundingBox();
  expect(aboutBox === null || (aboutBox.width <= 1 && aboutBox.height <= 1), "the paragraph takes no room on screen").toBe(true);
  // nothing visible between the title and the tabs: the gap is a margin, not a paragraph
  const headBox = await heading.boundingBox();
  const tabsBox = await page.getByTestId("payment-tabs").boundingBox();
  const gap = tabsBox!.y - (headBox!.y + headBox!.height);
  expect(gap, "the tabs follow the title").toBeLessThan(phone ? 72 : 48);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo transactions head, ${theme}`);
    await expectNoOverflow(page, `demo transactions head, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-transactions-head-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
