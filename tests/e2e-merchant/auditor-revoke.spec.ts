import { spawnSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, signIn } from "./helpers";
import { MERCHANT_E2E } from "./env";

/* Step 9 (WOW 5, B40): an Admin ends an Auditor's access from the Evidence page. A fresh fictional Auditor per project
   (desktop, mobile) with a November grant; the Admin sees it Active with "End access now", confirms, and the row reads
   Revoked with no button, also after a reload. Axe 0 and no horizontal scroll at the project's width. */
test("an Admin ends an Auditor's access from the Evidence page", async ({ page }, info) => {
  test.setTimeout(180_000);
  const email = `auditor.e2e.${info.project.name}@audit-firm.example`;
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "tests/e2e-merchant/auditor-grant-cli.ts", email], {
    env: { ...process.env, DATABASE_URL: MERCHANT_E2E.ownerUrl, CLEARLINE_SEED_PASSWORD: MERCHANT_E2E.password }, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);

  await signIn(page, "admin@straits-demo.example", info);
  await page.goto("/control/merchant/evidence");
  const row = page.getByTestId("auditor-access").getByRole("listitem").filter({ hasText: email });
  await expect(row).toHaveAttribute("data-state", "active");
  await expect(row).toContainText("2026-11");
  await expectNoAxeViolations(page, "evidence with an active auditor");
  await expectNoOverflow(page, "evidence with an active auditor");

  page.once("dialog", (d) => void d.accept());
  await row.getByRole("button", { name: "End access now" }).click();
  // the page refreshes itself: the row turns Revoked and its button goes
  await expect(row).toHaveAttribute("data-state", "revoked");

  await page.reload();
  const after = page.getByTestId("auditor-access").getByRole("listitem").filter({ hasText: email });
  await expect(after).toHaveAttribute("data-state", "revoked");
  await expect(after.getByRole("button", { name: "End access now" })).toHaveCount(0);
});
