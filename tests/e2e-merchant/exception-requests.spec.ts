import { expect, test } from "@playwright/test";
import { api, download, expectNoAxeViolations, expectNoOverflow, settled, signIn, signOut } from "./helpers";
import { reconciledDemo } from "./setup";

/* v4 M3b B161: an exception's "Resolution requests" table gives "Export CSV". Finance downloads the rows on screen
   (the demo's pending resolution on EX-BK-24830, fictional); Payment Operations sees no button and is refused. axe in
   both themes, no horizontal scroll, at the project's width (desktop 1280, phone 390). */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;
const EX = "EX-BK-24830";

test("exception resolution requests: Finance exports the table, Operations cannot", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await page.goto(`/control/merchant/exceptions/${EX}`);
  const table = page.getByRole("region", { name: "Resolution requests table" });
  await table.getByRole("row").nth(1).waitFor();
  const shown = await table.getByRole("row").count() - 1;
  const d = await download(page, () => page.getByTestId("export-exception-requests-csv").click());
  expect(d.name).toMatch(/^clearline-exception-requests-.*-EX-BK-24830\.csv$/);
  const lines = d.bytes.toString("utf8").trimEnd().split("\r\n");
  expect(lines[0]).toBe("exception,version,status,proposed_by,proposed_at_utc,payload_sha256,decision,decided_by,decided_at_utc,reason");
  expect(lines.length - 1).toBeGreaterThanOrEqual(shown); // one row per decision, so never fewer than the screen
  for (const l of lines.slice(1)) expect(l.startsWith(`${EX},v`)).toBe(true);
  await settled(page);
  await expectNoOverflow(page, `exception requests (${info.project.name})`);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `exception requests, ${theme} (${info.project.name})`);
    if (dir) { await page.locator("#approvals").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-exception-requests-${theme}.jpg`, type: "jpeg", quality: 80 }); }
  }
  await signOut(page);
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto(`/control/merchant/exceptions/${EX}`);
  await expect(page.getByRole("region", { name: "Resolution requests table" })).toBeVisible();
  await expect(page.getByTestId("export-exception-requests-csv")).toHaveCount(0);
  expect((await api(page, "GET", `/api/control/merchant/exports/exception-requests?exception=${EX}`)).status()).toBe(403);
});
