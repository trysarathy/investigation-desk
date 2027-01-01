import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, nav, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M5 part 1 (mockup 07-developers-dark): an Admin creates an API key (shown once), rotates it and revokes it.
 * Nobody else sees the page in the menu. Fictional data only. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Developers: create a key, see it once, rotate it, revoke it", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const where = (x: string) => `${x} (${info.project.name})`;
  const row = (status: string) => page.getByTestId("api-key-row").filter({ hasText: status });
  await resetMerchantDatabase();
  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Developers");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Developers");
  await expect(page.getByText("No API key yet.")).toBeVisible();
  await expectNoAxeViolations(page, where("developers, empty"));
  await expectNoOverflow(page, where("developers, empty"));

  const create = async (name: string) => {
    await settled(page);
    await page.getByTestId("create-key").locator("summary").click();
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("checkbox", { name: /matches:read/ }).check();
    await page.getByRole("button", { name: "Create key", exact: true }).click();
    const key = await page.getByTestId("one-time-key-value").inputValue();
    expect(key).toMatch(/^cl_test_[0-9a-f]{48}$/);
    return key;
  };
  const key = await create("Data warehouse sync");
  await expectNoAxeViolations(page, where("developers, the key shown once"));
  await expectNoOverflow(page, where("developers, the key shown once"));
  if (dir) await page.screenshot({ path: `${dir}/${info.project.name === "mobile" ? 390 : 1440}-developers-key-once-dark.jpg`, type: "jpeg", quality: 80, fullPage: true });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row("Active")).toContainText(key.slice(-4));
  expect(await page.content()).not.toContain(key);

  await test.step("the key reads transfers; no key, or a session alone, reads nothing", async () => {
    const url = "/api/control/v1/transfers?limit=2", auth = { authorization: `Bearer ${key}` };
    expect((await page.request.get(url)).status()).toBe(401); // signed in as an Admin, and still refused
    const ok = await page.request.get(url, { headers: auth });
    expect(ok.status()).toBe(200);
    expect((await ok.json()).data).toHaveLength(2);
    const matches = await page.request.get("/api/control/v1/matches", { headers: auth });
    expect(matches.status()).toBe(200);
    expect(Array.isArray((await matches.json()).data)).toBe(true);
    expect((await page.request.get("/api/control/v1/exceptions", { headers: auth })).status()).toBe(403); // this key was not given that scope
    expect((await (await page.request.get("/api/control/v1/openapi.json")).json()).openapi).toBe("3.1.0");
  });

  await test.step("Logs tab: each request with the key, its answer in words, never the key or the query", async () => {
    await page.getByTestId("dev-tab-logs").click();
    await expect(page.getByTestId("dev-tab-logs")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("api-log-row")).toHaveCount(3); // the session-only call had no key, so it is not listed
    // B381: the header counts every kept request; nothing is cut, so no "Showing the newest" line
    await expect(page.getByTestId("api-logs-counts")).toContainText("3 requests · 1 refused · last 30 days");
    await expect(page.getByTestId("api-logs-capped")).toHaveCount(0);
    await expect(page.getByTestId("api-log-row").first()).toContainText("GET /v1/exceptions");
    await expect(page.getByTestId("api-log-row").first()).toContainText("403 · Scope missing");
    await expect(page.getByTestId("api-log-row").filter({ hasText: "GET /v1/transfers" })).toContainText("200 · OK");
    // B197: the table filters to the requests typed and sorts the duration as a number
    await page.getByLabel("Filter requests").fill("/v1/exceptions");
    await expect(page.getByTestId("api-log-row")).toHaveCount(1);
    await page.getByLabel("Filter requests").fill("");
    await expect(page.getByTestId("api-log-row")).toHaveCount(3);
    const html = await page.content();
    expect(html).not.toContain(key);
    expect(html).not.toContain("limit=2");
    // B141: Export CSV holds the same requests with the masked key, never the key or the query
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-api-logs-csv").click()]);
    expect(download.suggestedFilename()).toMatch(/^clearline-api-requests-.+\.csv$/);
    const file = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
    expect(file.split("\r\n")[0]).toBe("time_utc,key_name,key,method,path,status,result,duration_ms");
    expect(file).toContain("/v1/exceptions,403,Scope missing");
    expect(file).not.toContain(key);
    expect(file).not.toContain("limit=2");
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, where(`api logs, ${theme}`));
      await expectNoOverflow(page, where(`api logs, ${theme}`));
      if (dir) await page.screenshot({ path: `${dir}/${info.project.name === "mobile" ? 390 : 1440}-api-logs-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  });

  await test.step("B381: past the newest 200, the header counts them all and says only the newest are listed", async () => {
    // fictional older requests written as the owner (the app login cannot write the log): 205 more, 5 of them refused
    await ownerQuery(`insert into api_request_log (org_id, key_id, at, method, path, status, duration_ms)
      select l.org_id, l.key_id, now() - (g || ' minutes')::interval, 'GET', '/v1/transfers', case when g > 200 then 429 else 200 end, 4
      from (select org_id, key_id from api_request_log order by id limit 1) l, generate_series(1, 205) g`);
    await page.reload();
    await expect(page.getByTestId("api-logs-counts")).toContainText("208 requests · 6 refused · last 30 days");
    await expect(page.getByTestId("api-logs-capped")).toHaveText("Showing the newest 200 of 208 requests. Export CSV has all of them.");
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, where(`api logs capped, ${theme}`));
      await expectNoOverflow(page, where(`api logs capped, ${theme}`));
      if (dir) await page.screenshot({ path: `${dir}/${info.project.name === "mobile" ? 390 : 1440}-api-logs-capped-${theme}.jpg`, type: "jpeg", quality: 80 });
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.getByTestId("dev-tab-keys").click();
    await expect(page.getByTestId("dev-tab-keys")).toHaveAttribute("aria-current", "page");
  });

  await test.step("rotate: a new key, and the old one is stopping", async () => {
    await settled(page);
    // the actions are on screen without scrolling the table sideways on a desktop
    if (info.project.name === "desktop") {
      await expect(row("Active").getByText("Rotate")).toBeInViewport({ ratio: 1 });
    }
    await row("Active").getByText("Rotate").click();
    await page.getByRole("button", { name: "Make the new key" }).click();
    expect(await page.getByTestId("one-time-key-value").inputValue()).not.toBe(key);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(row("Replaced, stopping")).toContainText(key.slice(-4));
    await expect(page.getByTestId("api-keys-count")).toHaveText("2");
  });
  await test.step("revoke stops the old key at once", async () => {
    await settled(page);
    await row("Replaced, stopping").getByText("Revoke").first().click();
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Revoke key" }).filter({ visible: true }).click(), /the key was revoked/);
    await expect(row("Revoked")).toContainText(key.slice(-4));
    await expect(page.getByTestId("api-keys-count")).toHaveText("1");
  });
  await expectNoOverflow(page, where("developers, keys"));
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`developers, ${theme}`));
    await page.evaluate(() => window.scrollTo(0, 0));
    if (dir) await page.screenshot({ path: `${dir}/${info.project.name === "mobile" ? 390 : 1440}-developers-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }

  await test.step("Payment Operations does not see the page listed, and cannot make a key", async () => {
    await context.clearCookies();
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto("/control/merchant/developers");
    await expect(page.getByTestId("api-keys-note")).toBeVisible();
    await expect(page.getByTestId("create-key")).toHaveCount(0);
    await expect(page.locator('a[href="/control/merchant/developers"]')).toHaveCount(0);
    await page.goto("/control/merchant/developers/logs");
    await expect(page.getByTestId("api-logs-note")).toBeVisible();
    await expect(page.getByTestId("api-log-row")).toHaveCount(0);
  });
});

test("API docs: every endpoint, its scope and fields, for any member; axe and no overflow in both themes", async ({ page }, info) => {
  const where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "admin@straits-demo.example", info);
  await page.goto("/control/merchant/developers");
  await page.getByTestId("api-docs-link").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("API docs");
  await expect(page.getByTestId("api-doc-endpoint")).toHaveCount(10);
  for (const [url, scope] of [["/api/control/v1/transfers", "transfers:read"], ["/api/control/v1/transfers/{id}", "transfers:read"], ["/api/control/v1/matches", "matches:read"], ["/api/control/v1/matches/{id}", "matches:read"], ["/api/control/v1/exceptions", "exceptions:read"], ["/api/control/v1/exceptions/{id}", "exceptions:read"], ["/api/control/v1/invoices", "invoices:read"], ["/api/control/v1/invoices/{id}", "invoices:read"], ["/api/control/v1/wallets", "wallets:read"], ["/api/control/v1/wallets/{id}", "wallets:read"]]) {
    await expect(page.getByTestId("api-doc-endpoint").filter({ has: page.getByText(url, { exact: true }) })).toContainText(scope);
  }
  await expect(page.getByTestId("api-doc-events")).toContainText("sync.completed: A posting, draft journal or reversal in Xero finished");
  expect(await page.content()).not.toMatch(/cl_(live|test)_[0-9a-f]{8,}/); // examples never carry a key
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`api docs, ${theme}`));
    await expectNoOverflow(page, where(`api docs, ${theme}`));
    await page.evaluate(() => window.scrollTo(0, 0));
    if (dir) await page.screenshot({ path: `${dir}/${info.project.name === "mobile" ? 390 : 1440}-api-docs-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
  // a member who cannot manage keys still reads the reference (it holds no company data)
  await page.context().clearCookies();
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto("/control/merchant/developers/api");
  await expect(page.getByTestId("api-doc-endpoint")).toHaveCount(10);
});
