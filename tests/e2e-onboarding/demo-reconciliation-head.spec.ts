import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B357 (mockup 04-reconciliation-dark: "Workspace / Reconciliation", "Reconciliation workbench 7 unmatched payments ·
 * 27 open invoices" with Tolerance and the suggestions button, then the two lists straight away): in the demo workspace
 * the paragraph "Pick a payment and the invoice it settles…" no longer sits under the title. It stays as the heading's
 * description for screen readers, out of sight. Dark and light at 1440 px, the phone at 390 px; axe and no sideways
 * scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Reconciliation: nothing between the title and the lists, as mockup 04", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  await expect(page.getByTestId("workbench-count")).toBeVisible({ timeout: 60_000 });
  const heading = page.getByRole("heading", { level: 1, name: /Reconciliation workbench/ });
  // the explanation is still there for screen readers, as the heading's description
  await expect(heading).toHaveAccessibleDescription(/A second person approves it before anything changes/);
  const aboutBox = await page.getByTestId("workbench-about").boundingBox();
  expect(aboutBox === null || (aboutBox.width <= 1 && aboutBox.height <= 1), "the paragraph takes no room on screen").toBe(true);
  // no paragraph of text is shown between the title row and the workbench
  const shown = await page.evaluate(() => {
    const h1 = document.querySelector("h1")!;
    const wb = document.querySelector('[data-testid="workbench"]')!;
    const bottom = h1.closest("div")!.getBoundingClientRect().bottom;
    const top = wb.getBoundingClientRect().top;
    return [...document.querySelectorAll("p")].filter((p) => {
      const r = p.getBoundingClientRect();
      // the sidebar is not between them (on a phone it is a closed drawer off the screen, B359)
      return r.height > 1 && !p.closest("#cl-sidebar") && r.top >= bottom - 1 && r.bottom <= top + 1;
    }).map((p) => p.textContent);
  });
  expect(shown, "no paragraph between the title and the lists").toEqual([]);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo reconciliation head, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation head, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-reconciliation-head-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
