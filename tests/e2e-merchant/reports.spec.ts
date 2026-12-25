import { expect, test } from "@playwright/test";
import { download, expectNoAxeViolations, expectNoOverflow, nav, signIn } from "./helpers";
import { reconciledDemo } from "./setup";

/* v4 M3b: the Reports screen: reconciliation report, aging, evidence files, CSV. Fictional data only. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots. */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Reports: reconciliation, aging, files and CSV", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await nav(page, "Reports");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reports");
  for (const tab of ["reconciliation", "aging", "files"] as const) {
    await page.getByTestId(`report-tab-${tab}`).click();
    await expect(page.getByTestId(`report-tab-${tab}`)).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId(tab === "reconciliation" ? "reconciliation-SGD" : tab === "aging" ? "aging-table" : "report-files")).toBeVisible();
    // a column squeezed to one letter per line shows as a very tall header (seen at 390 px)
    expect(Math.max(...(await page.locator("main table thead").evaluateAll((hs) => hs.map((h) => h.getBoundingClientRect().height)))), tab).toBeLessThan(60);
    await expectNoOverflow(page, `reports ${tab} (${info.project.name})`);
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, `reports ${tab}, ${theme} (${info.project.name})`);
      if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-reports-${tab}-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  }
  await test.step("the aging CSV holds the invoices on screen", async () => {
    await page.goto("/control/merchant/reports?tab=aging&entity=ENT-SG-01");
    const rows = await page.getByTestId("aged-invoice").count();
    expect(rows).toBeLessThanOrEqual(50);
    const text = (await download(page, () => page.getByTestId("export-report-csv").click())).bytes.toString("utf8");
    expect(text.trimEnd().split("\r\n")).toHaveLength(rows + 1);
    // B128: aged by days past due; an invoice with no due date in the accounting system is due on its issue date
    expect(text.split("\r\n")[0]).toBe("invoice,entity,issued_at,due_on,status,days_past_due,age_band,still_open,currency");
    await expect(page.getByRole("columnheader", { name: /Days past due/ })).toBeVisible();
    await expect(page.getByTestId("aging-due-note")).toContainText("accounting system");
    expect(text).not.toContain("ENT-SG-02");
  });
  await test.step("B189: a column hidden on the aging table stays hidden after a reload", async () => {
    const issued = page.getByRole("columnheader", { name: /^Issued/ });
    await expect(issued).toBeVisible();
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Issued" }).uncheck();
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByTestId("aged-invoice").first().waitFor();
    await expect(issued).toHaveCount(0);
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Issued" }).check();
    await page.keyboard.press("Escape");
    await expect(issued).toBeVisible();
  });
  await test.step("changing the month on the files tab stays on it, and a pack downloads", async () => {
    await page.goto("/control/merchant/reports?tab=files&entity=ENT-SG-01&month=2026-11");
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(/tab=files/);
    const f = await download(page, () => page.getByRole("link", { name: "Evidence pack, PDF" }).click());
    expect(f.bytes.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
