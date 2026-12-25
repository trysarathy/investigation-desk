import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ONBOARDING_E2E } from "./env";
import { ensureSampleCompany, owner } from "./sample-company";

/*
 * v4 P1 in the browser, desktop and phone: a visitor with no account opens the demo from the sign-in page (mockup
 * 08-login), reads every page of the menu with the "Demo workspace · sample data" strip, cannot write, cannot reach the
 * Security page or the platform console, and leaves. axe-core 0 violations and no sideways scroll on every page.
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);

test("Explore the demo workspace: no account, read only, every page", async ({ page }, info) => {
  test.setTimeout(400_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  const shoot = async (name: string) => { if (dir) await page.screenshot({ path: `${dir}/${size}-${name}.jpg`, type: "jpeg", quality: 80 }); };
  const closed = await page.request.get("/control/merchant", { maxRedirects: 0 }); // nothing is public before the demo is opened
  expect([closed.status(), closed.headers().location]).toEqual([307, expect.stringMatching(/\/control\/sign-in$/)]);
  // a link from another site sets nothing: it hops from our own page first, so a real sign-in is never hidden by the demo
  const far = await page.request.get("/control/demo", { maxRedirects: 0, headers: { "sec-fetch-site": "cross-site" } });
  expect([far.status(), far.headers()["set-cookie"], await far.text()]).toEqual([200, undefined, expect.stringContaining('content="0;url=/control/demo"')]);
  await page.goto("/control/sign-in");
  const card = page.getByTestId("demo-card");
  await expect(card).toContainText("Explore the demo workspace");
  await expectNoAxeViolations(page, "sign-in with the demo card");
  await expectNoOverflow(page, "sign-in with the demo card");
  await shoot("sign-in");

  await card.getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  const notice = page.getByTestId("public-demo-notice");
  await expect(notice).toContainText("Demo workspace · sample data");
  await expect(page.getByTestId("workspace-sample-tag")).toBeVisible();

  const menu = await page.locator("nav a[href^='/control/merchant']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
  expect(menu.length).toBeGreaterThan(8);
  for (const href of menu) {
    const res = await page.goto(href);
    expect(res!.status(), href).toBe(200);
    await expect(notice, href).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first(), href).toBeVisible();
    await expect(page.getByRole("heading", { name: /went wrong|not found/i }), href).toHaveCount(0);
    await expectNoAxeViolations(page, `demo ${href}`);
    await expectNoOverflow(page, `demo ${href}`);
    await shoot(`demo${href.replace("/control/merchant", "").replaceAll("/", "-") || "-home"}`);
  }

  // the one form a visitor may send; live chain reads are off in this suite, and the page says so
  await page.goto("/control/merchant/wallets/try");
  await page.getByLabel("Wallet address").fill("0x" + "ab12cd34ef".repeat(4));
  await page.getByRole("button", { name: "Read transfers" }).click();
  await expect(page.getByTestId("try-error")).toContainText("not switched on here yet");
  await expectNoAxeViolations(page, "demo, try a real wallet");
  await expectNoOverflow(page, "demo, try a real wallet");

  const status = (path: string, method: string) => page.evaluate(async ([p, m]) => (await fetch(p, { method: m, headers: { "content-type": "application/json", "idempotency-key": "public-demo-e2e-1" }, body: "{}" })).status, [path, method]);
  for (const path of ["/api/control/merchant/runs", "/api/control/org", "/api/control/security/revoke-others"]) expect([401, 403, 404, 405], path).toContain(await status(path, "POST"));
  expect((await owner(`select 1 from audit_events where actor_user_id = 'svc-demo-visitor'`)).length).toBe(0); // it wrote nothing
  for (const path of ["/control/security", "/control/platform"]) { await page.goto(path); await expect(page, path).toHaveURL(/\/control\/sign-in$/); }

  await page.goto("/control/merchant");
  await notice.getByRole("link", { name: "Leave the demo" }).click();
  await expect(page).toHaveURL(/\/control\/sign-in$/);
  await page.goto("/control/merchant");
  await expect(page).toHaveURL(/\/control\/sign-in$/);
  // a forged cookie opens nothing
  await page.context().addCookies([{ name: "clearline.demo", value: `${"a".repeat(32)}.9999999999.${"A".repeat(43)}`, url: ONBOARDING_E2E.origin }]);
  await page.goto("/control/merchant");
  await expect(page).toHaveURL(/\/control\/sign-in$/);
});

/*
 * v4 P1 follow-up: a visitor does not stop at the menu. From each list they open the first record (a payment,
 * an exception, a settlement batch, an upload): each opens in the demo session with the strip, a heading and no error
 * page, passes axe and has no sideways scroll, and nothing is written.
 */
test("Explore the demo workspace: the first record of each list opens, read only", async ({ page }, info) => {
  test.setTimeout(300_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  const notice = page.getByTestId("public-demo-notice");
  const lists = [
    ["/control/merchant/payments", "/control/merchant/payments/"],
    ["/control/merchant/exceptions", "/control/merchant/exceptions/"],
    ["/control/merchant/batches", "/control/merchant/batches/"],
    ["/control/merchant/uploads", "/control/merchant/uploads/"],
  ] as const;
  let opened = 0;
  for (const [list, prefix] of lists) {
    const res = await page.goto(list);
    expect(res!.status(), list).toBe(200);
    const href = await page.locator(`main a[href^='${prefix}']`).first().getAttribute("href", { timeout: 5_000 }).catch(() => null);
    if (!href) continue; // this sample has no record of that kind
    const open = await page.goto(href);
    expect(open!.status(), href).toBe(200);
    await expect(notice, href).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first(), href).toBeVisible();
    await expect(page.getByRole("heading", { name: /went wrong|not found/i }), href).toHaveCount(0);
    await expectNoAxeViolations(page, `demo ${href}`);
    await expectNoOverflow(page, `demo ${href}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-record${prefix.replace("/control/merchant", "").replaceAll("/", "-")}.jpg`, type: "jpeg", quality: 80 });
    opened++;
  }
  expect(opened, "at least a payment and an exception open").toBeGreaterThanOrEqual(2);
  expect((await owner(`select 1 from audit_events where actor_user_id = 'svc-demo-visitor'`)).length).toBe(0); // it wrote nothing
});
