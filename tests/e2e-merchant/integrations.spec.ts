import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, nav, signIn } from "./helpers";
import { reconciledDemo } from "./setup";

/* v4 M3b: the Integrations screen: sources, accounting systems, sync log, setup links. Fictional data only. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots. */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Integrations: sources, accounting systems and setup links", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await nav(page, "Integrations");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Integrations");
  await expect(page.getByTestId("source-tron")).toBeVisible();
  await expect(page.getByTestId("ledger-row-xero")).toContainText("Off on this server");
  await expect(page.getByTestId("ledger-row-qbo")).toBeVisible();
  await expect(page.getByTestId("ledger-row-netsuite")).toContainText("Not built yet");
  // B251: both tables export, and the file holds the rows the screen shows
  for (const [table, rowsShown] of [["sources", "integration-sources"], ["ledgers", "integration-ledgers"]] as const) {
    const res = await page.request.get(`/api/control/merchant/exports/integrations?table=${table}`);
    expect(res.status()).toBe(200);
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines.length - 1).toBe(await page.getByTestId(rowsShown).locator("tbody tr").count());
    await expect(page.getByTestId(`export-integrations-${table}-csv`)).toBeVisible();
  }
  // a sample organisation has no uploads or postings; the live upload journey (uploads.spec.ts) checks the rows
  await expect(page.getByText("Nothing has come in or gone out yet.")).toBeVisible();
  expect(Math.max(...(await page.locator("main table thead").evaluateAll((hs) => hs.map((h) => h.getBoundingClientRect().height))))).toBeLessThan(60);
  await expectNoOverflow(page, `integrations (${info.project.name})`);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `integrations, ${theme} (${info.project.name})`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-integrations-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
  await page.getByRole("link", { name: "Open Uploads" }).click();
  await expect(page).toHaveURL(/\/control\/merchant\/uploads/);
});
