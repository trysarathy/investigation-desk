import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, signOut } from "./helpers";
import { MERCHANT_E2E } from "./env";
import { reconciledDemo } from "./setup";

/*
 * v4 Overview (mockup 01-overview): KPI strip, received by chain, exceptions by type; axe 0 and no horizontal overflow,
 * light and dark. CLEARLINE_SHELL_SHOTS=<dir> saves the PR screenshots.
 */
const shots = process.env.CLEARLINE_SHELL_SHOTS;

test("the v4 overview: five KPI cells, received by chain, exceptions by type, light and dark", async ({ page }, info) => {
  test.setTimeout(300_000);
  await reconciledDemo(page, info);
  await signIn(page, "admin@straits-demo.example", info);
  for (const theme of ["dark", "light"] as const) {
    await page.context().addCookies([{ name: "clearline_theme", value: theme, url: MERCHANT_E2E.origin }]);
    await page.goto("/control/merchant/overview");
    await settled(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Overview");
    await expect(page.getByTestId("overview-kpis").getByRole("listitem")).toHaveCount(5);
    await expect(page.getByTestId("kpi-matched")).toContainText(/\d+(\.\d)?%|–/);
    await expect(page.getByTestId("kpi-accounting")).toContainText(/Preview only|Posting on/);
    await expect(page.getByTestId("received-chart")).toBeAttached();
    await expect(page.getByTestId("overview-exceptions").or(page.getByTestId("overview-no-exceptions"))).toBeVisible();
    await expect(page.getByTestId("overview-connectors").getByRole("row")).not.toHaveCount(0);
    await expect(page.getByTestId("connector-provider")).toBeVisible();
    await expect(page.getByTestId("audit-verified")).toContainText("Audit log verified"); // admin may export evidence; fresh e2e chain is intact
    await expect(page.getByTestId("overview-report")).toHaveAttribute("href", /\/control\/merchant\/month-end\?entity=.+&month=\d{4}-\d{2}$/);
    await expectNoAxeViolations(page, `overview ${theme}`);
    await expectNoOverflow(page, `overview ${theme}`);
    if (shots) await page.screenshot({ path: `${shots}/overview-${info.project.name === "mobile" ? 390 : 1440}-${theme}.png`, fullPage: info.project.name !== "mobile" });
  }
  await signOut(page);
});
