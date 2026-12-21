import { expect, test } from "@playwright/test";
import { download, expectNoAxeViolations, expectNoOverflow, nav, signIn } from "./helpers";
import { reconciledDemo } from "./setup";

/* v4 M3b: the Journal screen: debit and credit lines, balance check, filters, CSV. Fictional data only. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots. */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Journal: balanced lines, filters and CSV", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`;
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await nav(page, "Journal");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Journal");
  await expect(page.getByTestId("journal-balance")).toContainText("Every entry balances.");
  await expectNoAxeViolations(page, where("journal"));
  await expectNoOverflow(page, where("journal"));
  await page.goto("/control/merchant/journal?entity=ENT-SG-01");
  await expect(page.getByTestId("journal-line").filter({ hasText: "JP-CONF-PP-24817" })).toHaveCount(3);
  if (dir) {
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, where(`journal, ${theme}`));
      await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-journal-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  }
  const lines = await page.getByTestId("journal-line").count();
  expect(lines).toBeLessThanOrEqual(50);
  const file = await download(page, () => page.getByTestId("export-journal-csv").click());
  const text = file.bytes.toString("utf8");
  expect(text.trimEnd().split("\r\n")).toHaveLength(lines + 1);
  expect(text).not.toContain("ENT-SG-02");
});
