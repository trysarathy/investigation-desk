import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ONBOARDING_E2E } from "./env";
import { ensureSampleCompany, owner } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * v4 P1 in the browser, desktop and phone: a visitor with no account opens the demo from the sign-in page (mockup
 * 08-login), reads every page of the menu with the "Demo workspace · sample data" strip, cannot write, cannot reach the
 * Security page or the platform console, and leaves. axe-core 0 violations and no sideways scroll on every page.
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
// B272: a demo page can answer 200 and still throw on the server while rendering part of itself (seen once as a
// TypeError on the phone Overview, B271). Each test fails on any such error, and names its route, type and frames.
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });
// B289: leaving a page before its HTML has finished streaming makes Node log "TypeError: controller[kState]
// .transformAlgorithm is not a function" on the server (reproduced locally: 9 of 40 abandoned loads, 0 of 80 waited).
// That was the B271/B272 error: a test clicked "Open demo" and went to the next page while the Overview still streamed.
// So a test waits for the Overview to finish loading before it moves on; the error check above stays as strict.
async function openDemo(page: Page, card: Locator = page.getByTestId("demo-card")) {
  await card.getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
}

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
  // B299 (mockup 08-login): "Open demo" is a bordered button in the card's ink, not an underlined accent link
  const open = card.getByRole("link", { name: "Open demo" });
  const look = await open.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color }));
  const ink = await card.getByRole("heading", { name: "Explore the demo workspace" }).evaluate((h) => getComputedStyle(h).color);
  expect(look, "Open demo looks like a button").toEqual({ line: "none", color: ink });
  await expectNoAxeViolations(page, "sign-in with the demo card");
  await expectNoOverflow(page, "sign-in with the demo card");
  await shoot("sign-in");

  await openDemo(page, card);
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

  // B284: on the desktop the Confirmation depth card fits its half of Wallets (mockup 06): no column cut off at the edge
  if (size === 1440) {
    await page.goto("/control/merchant/wallets");
    const depth = page.getByRole("region", { name: /Confirmation depth table/ });
    await expect(depth.getByRole("columnheader", { name: "Used for matching" })).toBeVisible();
    expect(await depth.evaluate((el) => el.scrollWidth - el.clientWidth), "the depth table needs no sideways scroll at 1440 px").toBeLessThanOrEqual(0);
    // B300 (mockup 06): "Try a real wallet" is a bordered button at the head's right, not an underlined link
    const tryLook = await page.getByTestId("try-wallet-link").evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, border: getComputedStyle(a).borderTopStyle }));
    expect(tryLook, "Try a real wallet looks like a button").toEqual({ line: "none", border: "solid" });
    // B301: every "Final at" cell is one line of text, as mockup 06's "Final after"
    const tall = await depth.evaluate((el) => [...el.querySelectorAll("tbody td:nth-child(3)")].filter((td) => { const r = document.createRange(); r.selectNodeContents(td); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1; }).map((td) => td.textContent));
    expect(tall, "no depth row wraps onto two lines at 1440 px").toEqual([]);
    // B405 (mockup 06): every Last block number is quiet text, the same colour as the page's muted words
    const blocks = await page.evaluate(() => {
      const table = [...document.querySelectorAll("table")].find((t) => [...t.querySelectorAll("th")].some((th) => th.textContent?.trim().startsWith("Last block")))!;
      const col = [...table.querySelectorAll("thead th")].findIndex((th) => th.textContent?.trim().startsWith("Last block"));
      const probe = document.createElement("span"); probe.style.color = "var(--muted)"; table.appendChild(probe);
      const muted = getComputedStyle(probe).color; probe.remove();
      const cells = [...table.querySelectorAll("tbody tr")].map((tr) => tr.children[col]?.querySelector("span")).filter((x): x is HTMLElement => !!x);
      return { count: cells.length, loud: cells.filter((c) => getComputedStyle(c).color !== muted).map((c) => c.textContent) };
    });
    expect(blocks.count, "the wallets list shows Last block").toBeGreaterThan(0);
    expect(blocks.loud, "no Last block in full ink").toEqual([]);
    // B406 (mockup 06): the Sync column is a short chip, a dot and one word on one line; the time stays in its title
    const chips = await page.getByTestId("wallet-sync").evaluateAll((els) => els.map((el) => ({ dot: !!el.querySelector("[aria-hidden=true]"), h: Math.round(el.getBoundingClientRect().height), seen: [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("") })));
    expect(chips.length, "the wallets list has Sync chips").toBeGreaterThan(0);
    expect(chips.filter((c) => !c.dot || c.h > 24 || /\d{2}:\d{2}/.test(c.seen)), "every Sync chip is a dot and a short word, no time on it").toEqual([]);
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    // B300: the page now has a button, whose colours ease over --cl-dur; axe must read them after that ends, not mid-way
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await depth.evaluate((el) => el.scrollWidth - el.clientWidth), "light theme too").toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page, "demo wallets, light");
    await shoot("demo-wallets-light");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    // B285 (B321 for Trade cases, B323 for Runs): the main lists fit the desktop card too (mockups 02 and 05): the last column is not cut at the edge
    for (const [path, last] of [["payments", "Status"], ["exceptions", "Suggested resolution"], ["invoices", "Next"], ["trade", "Paid"], ["runs", "Rule-change notices"]]) {
      await page.goto(`/control/merchant/${path}`);
      const header = page.getByRole("columnheader", { name: last, exact: true }).first();
      await expect(header).toBeVisible();
      const box = header.locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
      for (const theme of ["dark", "light"]) {
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `${path} (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
      }
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      await shoot(`demo-${path}-fits`);
    }
    // B315 (Journal in the list style of mockup 02: "INV-20481" plain monospace ink): a journal line's invoice number is
    // not an underlined accent link, still underlined on keyboard focus; the lines stay one row each and fit 1440 px
    await page.goto("/control/merchant/journal");
    const jInv = page.getByTestId("journal-line").locator("a[href^='/control/merchant/payments/']");
    await expect(jInv.first()).toBeVisible();
    const jLook = await jInv.first().evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color }));
    expect(jLook.line, "journal invoice number not underlined").toBe("none");
    expect(jLook.color, "journal invoice number in the table's ink").toBe(jLook.ink);
    await jInv.first().focus();
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    expect(await page.locator("[data-testid='journal-line'] a:focus").evaluate((a) => getComputedStyle(a).textDecorationLine), "focused journal invoice is underlined").toBe("underline");
    await expectNoAxeViolations(page, "journal invoice numbers in ink (1440)");
    await expectNoOverflow(page, "journal invoice numbers in ink (1440)");
    await shoot("demo-journal-ink");
    // B320 (list style of mockup 02: IDs in plain monospace ink): a trade case reference and a Close "Needs attention" payment
    // ID are not underlined accent links (still underlined on keyboard focus), with their small line under them and axe clean
    for (const [path, row, name] of [["trade", "[data-testid^='trade-case-']", "trade case reference"], ["month-end", "[data-testid='attention-row']", "needs attention payment ID"]]) {
      await page.goto(`/control/merchant/${path}`);
      const link = page.locator(`${row} a[href^='/control/merchant/']`).first();
      await expect(link).toBeVisible();
      const look = await link.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color }));
      expect(look.line, `${name} not underlined`).toBe("none");
      expect(look.color, `${name} in the table's ink`).toBe(look.ink);
      await link.focus();
      await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      expect(await page.locator(`${row} a:focus`).evaluate((a) => getComputedStyle(a).textDecorationLine), `focused ${name} is underlined`).toBe("underline");
      await expectNoAxeViolations(page, `${name} in ink (1440)`);
      await expectNoOverflow(page, `${name} in ink (1440)`);
      await shoot(`demo-${path}-ink`);
    }
    // B293 (mockup 05 "Hold 40.00 as customer credit"): the suggested resolution names the amount it is about
    await page.goto("/control/merchant/exceptions");
    await expect(page.getByTestId("exception-suggestion").filter({ hasText: /^Hold \d[\d,]*\.\d{2} [A-Z]{3} as customer credit$/ }).first()).toBeVisible();
    await expect(page.getByTestId("exception-suggestion").filter({ hasText: /^Ask the customer for \d[\d,]*\.\d{2} [A-Z]{3}$/ }).first()).toBeVisible();
    await expectNoOverflow(page, "exceptions with amounts in the suggestions (1440)");
    await shoot("demo-exceptions-suggestion");
    // B312 (mockup 05 "EX-1042"): an exception's ID is in the table's ink, not an underlined accent link; it is still the
    // row's link, underlined on keyboard focus
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      const id = page.locator("a[data-exception-id]").first();
      const look = await id.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color }));
      const ink = await page.getByTestId("exception-amount").first().evaluate((el) => getComputedStyle(el).color);
      expect(look, `the exception ID is plain text in ink (${theme})`).toEqual({ line: "none", color: ink });
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.locator("a[data-exception-id]").first().focus();
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab"); // focus from the keyboard, so :focus-visible applies
    expect(await page.locator("a[data-exception-id]:focus").evaluate((a) => getComputedStyle(a).textDecorationLine), "focused ID is underlined").toBe("underline");
    // B304 (mockup 05 "Lumen Retail · INV-20481", "Invoice asked Tron USDT; … Confirm and ..."): Payment / invoice is one
    // line; a suggested resolution is at most two (as the age and its target), cut with an ellipsis, whole in its title
    const paymentLines = await page.locator("[data-testid='exception-payment'], [data-testid='exception-sender']").evaluateAll((els) => els.map((el) => {
      const tops = new Set<number>();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        const r = document.createRange(); r.selectNodeContents(t);
        for (const rect of r.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top / 4));
      }
      return `${el.textContent?.trim()}: ${tops.size}`;
    }));
    expect(paymentLines.length, "the exceptions list has rows").toBeGreaterThan(0);
    expect(paymentLines.filter((l) => !/: 1$/.test(l)), "Payment / invoice cells on more than one line at 1440 px").toEqual([]);
    const tallSuggestions = await page.getByTestId("exception-suggestion").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height > 2.6 * (parseFloat(getComputedStyle(el).lineHeight) || 1.3 * parseFloat(getComputedStyle(el).fontSize))).map((el) => el.textContent));
    expect(tallSuggestions, "suggested resolutions taller than two lines at 1440 px").toEqual([]);
    for (const el of await page.getByTestId("exception-suggestion").all()) expect(await el.getAttribute("title"), "the whole suggestion is in its title").toBeTruthy();
    // B313 (mockup 05: "Suggested resolution" header and "3 d" ages on one line): the headers and every age, late or
    // not, are one line; a late age still says so in words ("late"), with its target in the title
    const twoLine = (sel: string) => page.locator(sel).evaluateAll((els) => els.filter((el) => {
      const tops = new Set<number>();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        const r = document.createRange(); r.selectNodeContents(t);
        for (const rect of r.getClientRects()) if (rect.width > 0 && (t.parentElement?.closest(".sr-only, [class*='srOnly']") == null)) tops.add(Math.round(rect.top / 4));
      }
      return tops.size > 1;
    }).map((el) => el.textContent?.trim()));
    expect(await twoLine("main table:has([data-testid='exception-suggestion']) thead th"), "exception headers on two lines at 1440 px").toEqual([]);
    await page.goto("/control/merchant/exceptions?status=all");
    expect(await twoLine("main [title^='Opened ']"), "exception ages on two lines at 1440 px").toEqual([]);
    const late = page.getByTestId("exception-late");
    if (await late.count()) {
      await expect(late.first()).toContainText(/ late\b/);
      expect(await late.first().getAttribute("title")).toMatch(/Target: \d+ days\./);
    }
    // B326 (mockup 05 shows every column whole): the All tab carries the longest type and status, and scrolled 20 px
    // sideways at 1440 px, cutting "Suggested resolution"; it fits the card now, dark and light
    const allBox = page.getByRole("columnheader", { name: "Suggested resolution", exact: true }).first().locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      expect(await allBox.evaluate((el) => el.scrollWidth - el.clientWidth), `exceptions, All tab (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
    }
    // B396 (mockup 05, design source `.st`): Type and Status are 11.5 px medium tags with 4 px corners; a Type has the
    // 6 px dot, a Status has none
    const tagLook = await page.locator("[data-testid='exception-type'], [data-testid='exception-queue-status']").evaluateAll((els) => els.map((el) => {
      const c = getComputedStyle(el);
      return { size: c.fontSize, weight: c.fontWeight, radius: c.borderTopLeftRadius, pad: `${c.paddingTop} ${c.paddingLeft}`, dot: el.querySelector("span[aria-hidden='true']") !== null, type: el.getAttribute("data-testid") === "exception-type" };
    }));
    expect(tagLook.filter((t) => t.type).length, "type tags shown").toBeGreaterThan(0);
    expect(tagLook.filter((t) => !t.type).length, "status tags shown").toBeGreaterThan(0);
    for (const t of tagLook) expect(t, "exception tag as mockup 05").toEqual({ size: "11.5px", weight: "500", radius: "4px", pad: "2px 7px", dot: t.type, type: t.type });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await shoot("demo-exceptions-all-fits");
    // B407 (mockups 01-07, design source plain `th`: no sort arrows): an unsorted header shows its arrow only on hover
    // or focus, the sorted column shows its arrow; the headers stay buttons with aria-sort
    const arrows = page.locator("main thead th[aria-sort] span[class*='sortIcon']");
    expect(await arrows.count(), "sortable headers").toBeGreaterThan(0);
    const shown = () => arrows.evaluateAll((els) => els.filter((el) => Number(getComputedStyle(el).opacity) > 0).length);
    await page.mouse.move(0, 0);
    await expect.poll(shown, "no sort arrow shows on an unsorted table").toBe(0);
    const amount = page.locator("main thead th[aria-sort]").filter({ hasText: /^Amount/ }).first().getByRole("button");
    await amount.hover();
    await expect.poll(shown, "hovering a header shows its arrow").toBe(1);
    await amount.click();
    await page.mouse.move(0, 0);
    await expect(page.locator("main thead th[aria-sort='descending']").filter({ hasText: /^Amount/ })).toHaveCount(1);
    await expect.poll(shown, "the sorted column keeps its arrow").toBe(1);
    await page.reload();
    await expect(page.locator("main a[data-exception-id]").first()).toBeVisible();
    // B397 (mockup 05, design source `td.mono`): the exception ID is 12 px monospace at normal weight, not bold, though
    // it is the row's header cell
    const exIdLook = await page.locator("main a[data-exception-id]").evaluateAll((els) => els.map((el) => `${getComputedStyle(el).fontWeight} ${getComputedStyle(el).fontSize}`));
    expect(exIdLook.length, "exception IDs shown").toBeGreaterThan(0);
    expect([...new Set(exIdLook)], "exception IDs as mockup 05").toEqual(["400 12px"]);
    // B388 (mockup 05-exceptions-dark: "Lumen Retail · INV-20481" in the table's ink): the queue's invoice number is the
    // link to its payment but not an underlined accent link, in dark and light; underlined on keyboard focus
    const exId = page.getByTestId("exception-invoice-link").first();
    await expect(exId).toBeVisible();
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      const exLook = await exId.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color }));
      expect(exLook.line, `exception invoice number not underlined (${theme})`).toBe("none");
      expect(exLook.color, `exception invoice number in the table's ink (${theme})`).toBe(exLook.ink);
      await expectNoAxeViolations(page, `exceptions invoice numbers in ink (${theme})`);
    }
    await exId.focus();
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    expect(await exId.evaluate((a) => getComputedStyle(a).textDecorationLine), "exception invoice number underlined on keyboard focus").toBe("underline");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    // B328 (mockup 02-transactions-dark: "INV-20481" plain monospace in the table's ink): on Transactions the invoice
    // number is the row's link but not an underlined accent link, in dark and light; underlined on keyboard focus
    await page.goto("/control/merchant/payments");
    const txId = page.getByTestId("payment-open").first();
    await expect(txId).toBeVisible();
    // B402 (mockup 02): the invoice number is monospace at normal weight, like the Time beside it, though it is the
    // row's header cell
    const txWeights = await page.getByTestId("payment-open").evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight));
    expect([...new Set(txWeights)], "transaction invoice numbers at normal weight, as mockup 02").toEqual(["400"]);
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      const txLook = await txId.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color }));
      expect(txLook.line, `transaction invoice number not underlined (${theme})`).toBe("none");
      expect(txLook.color, `transaction invoice number in the table's ink (${theme})`).toBe(txLook.ink);
      await expectNoAxeViolations(page, `transactions invoice numbers in ink (${theme})`);
    }
    await txId.focus();
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    expect(await txId.evaluate((a) => getComputedStyle(a).textDecorationLine), "underlined on keyboard focus").toBe("underline");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    // B314 (Invoices in the list style of mockup 02: "INV-20481" plain monospace ink, "Lumen Retail" on one line): the
    // invoice number is not an underlined accent link, a customer and the next step ("Open exception") are one line each
    await page.goto("/control/merchant/invoices");
    const firstId = page.getByTestId("invoice-row").locator("a[href^='/control/merchant/payments/']").first();
    await expect(firstId).toBeVisible();
    const idLook = await firstId.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color }));
    expect(idLook.line, "invoice number not underlined").toBe("none");
    expect(idLook.color, "invoice number in the table's ink").toBe(idLook.ink);
    // the visible words only: a link's screen-reader text (" INV-2122", 1 px and clipped) is not a line
    const invLines = await page.locator("[data-testid='invoice-customer'], [data-testid='invoice-row'] td:last-child a").evaluateAll((els) => els.flatMap((el) => {
      const tops = new Set<number>();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if (t.parentElement && getComputedStyle(t.parentElement).position === "absolute") continue;
        const r = document.createRange(); r.selectNodeContents(t);
        for (const rect of r.getClientRects()) if (rect.width > 1 && rect.height > 1) tops.add(Math.round(rect.top / 4));
      }
      return tops.size > 1 ? [`${(el.textContent ?? "").trim()}: ${tops.size}`] : [];
    }));
    expect(await page.getByTestId("invoice-customer").count(), "the demo's invoices name their customer").toBeGreaterThan(0);
    // B403 (mockup 02 `td.mono`: "INV-20481" at normal weight): linked and unlinked invoice numbers alike, not bold
    const invWeights = await page.locator("[data-testid='invoice-row'] th").evaluateAll((els) => els.map((th) => getComputedStyle(th.querySelector("a, span")!).fontWeight));
    expect(invWeights.length, "the demo lists invoices").toBeGreaterThan(0);
    expect(new Set(invWeights), "every invoice number at weight 400").toEqual(new Set(["400"]));
    expect(invLines, "Invoices customer or next step on more than one line at 1440 px").toEqual([]);
    expect(await page.getByTestId("invoice-customer").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth && el.getAttribute("title") !== el.textContent).length), "a cut customer keeps its full name on hover").toBe(0);
    await expectNoAxeViolations(page, "invoices one line a row (1440)");
    await expectNoOverflow(page, "invoices one line a row (1440)");
    await shoot("demo-invoices-one-line");
    // B295 (mockup 01): on the Overview a connector's source name stays on one line ("Provider / export" wrapped at
    // 1440 px), and the Connectors table still fits its card
    await page.goto("/control/merchant/overview");
    const connectors = page.getByTestId("overview-connectors");
    await expect(connectors).toBeVisible();
    // B400 (mockup 01: Type and Confirmation depth each on one line): "finalized checkpoint + 12 blocks" wrapped, and
    // keeping it whole wrapped "Onchain · TRC-20 (TronGrid)" instead
    const lines = await connectors.locator("tbody tr td:is(:first-child, :nth-child(2), :nth-child(6))").evaluateAll((tds) => tds.map((td) => {
      const tops = new Set<number>();
      const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if ((t.textContent ?? "").trim().length < 2) continue; // a chain's one-letter mark sits in its own circle
        const r = document.createRange(); r.selectNodeContents(t);
        for (const rect of r.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top / 4));
      }
      return `${td.textContent?.trim()}: ${tops.size}`;
    }));
    expect(lines.length, "the Connectors table has rows").toBeGreaterThan(0);
    for (const l of lines) expect(l, "a connector's source, type and confirmation depth are each on one line").toMatch(/: [01]$/);
    expect(lines.filter((l) => /: 1$/.test(l)).length, "source, type and depth cells with text").toBeGreaterThan(lines.length / 2);
    const conBox = page.getByRole("region", { name: "Connectors table, scrolls sideways" });
    expect(await conBox.evaluate((el) => el.scrollWidth - el.clientWidth), "the Connectors table needs no sideways scroll at 1440 px").toBeLessThanOrEqual(0);
    // B401 (mockup 01 "USD equivalent per day · ■ Base ■ Ethereum ■ Tron ■ Solana"): the chart's legend sits on the
    // card's title row, one swatch and name per chain, each exact total on hover; the totals stay in one quiet line
    // under the bars, with no second set of swatches
    const legend = page.getByTestId("received-legend");
    const rbcTitle = (await page.locator("#rbc-h").boundingBox())!;
    const items = legend.locator("[data-network]");
    expect(await items.count(), "the demo month has chains in the legend").toBeGreaterThan(1);
    for (const box of await items.evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, title: e.getAttribute("title") }; }))) {
      expect(box.title, "each chain's exact total on hover").toMatch(/^[A-Za-z ]+: [\d,.]+.* · \d[\d,]* transfers?$/);
      expect(Math.abs((box.top + box.bottom) / 2 - (rbcTitle.y + rbcTitle.height / 2)), "the legend is on the title row at 1440 px").toBeLessThan(6);
    }
    const totals = page.getByTestId("received-totals");
    await expect(totals).toContainText(/\d transfers?/);
    await expect(totals.locator('[class*="swatch"]')).toHaveCount(0);
    await shoot("demo-overview-legend");
    // B307 (mockup 01 "Exceptions by type"): each type is one line in the card's ink ("Batch does not tie to the / bank"
    // wrapped, as an underlined link), the short name the Transactions chip uses, the full name in its title
    const ebt = page.getByTestId("overview-exceptions");
    await expect(ebt.locator("tbody tr").first()).toBeVisible();
    const typeCells = await ebt.locator("tbody td:first-child a").evaluateAll((as) => as.map((a) => {
      const r = document.createRange(); r.selectNodeContents(a);
      const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top / 4)));
      return { text: a.textContent, lines: tops.size, line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, cut: a.scrollWidth > a.clientWidth, title: a.getAttribute("title") };
    }));
    const cardInk = await page.locator("#ebt-h").evaluate((h) => getComputedStyle(h).color);
    for (const c of typeCells) expect({ ...c, title: undefined }, `${c.text} is one plain line`).toEqual({ text: c.text, lines: 1, line: "none", color: cardInk, cut: false, title: undefined });
    expect(typeCells.map((c) => c.text)).not.toContain("Batch does not tie to the bank");
    const notTied = typeCells.find((c) => c.text === "Batch not tied");
    if (notTied) expect(notTied.title).toBe("Batch does not tie to the bank");
    expect(await ebt.evaluate((el) => el.scrollWidth - (el.parentElement?.clientWidth ?? 0)), "the Exceptions by type table fits its card").toBeLessThanOrEqual(0);
    // B411 (mockup 01): "View queue →", and Oldest a left-aligned age in the secondary text, not a right-aligned figure
    await expect(page.getByTestId("overview-view-queue")).toHaveText("View queue →");
    const oldest = await ebt.getByTestId("overview-exception-oldest").first().evaluate((td) => ({ align: getComputedStyle(td).textAlign, color: getComputedStyle(td).color, size: getComputedStyle(td).fontSize }));
    expect(oldest.align === "left" || oldest.align === "start", "Oldest is left-aligned").toBe(true);
    expect(oldest.size).toBe("12px");
    expect(oldest.color, "Oldest is the secondary text, not the card's ink").not.toBe(cardInk);
    // B310 (mockup 01): "Reconciliation report" at the head's right is a bordered button in the page's ink, not an
    // underlined accent link
    const report = page.getByTestId("overview-report");
    const reportLook = await report.evaluate((a) => ({ line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, border: getComputedStyle(a).borderTopStyle }));
    const pageInk = await page.getByRole("heading", { level: 1 }).evaluate((h) => getComputedStyle(h).color);
    expect(reportLook, "Reconciliation report looks like a button").toEqual({ line: "none", color: pageInk, border: "solid" });
    // B316 (Reports > Aging in the list style of mockup 02: "INV-20481" plain monospace ink): an open invoice's number is
    // not an underlined accent link (it was, beside plain numbers of invoices with no payment), and both look the same
    await page.goto("/control/merchant/reports?tab=aging");
    const agedIds = page.getByTestId("aged-invoice").locator("td:first-child a, th:first-child a, td:first-child span, th:first-child span");
    await expect(agedIds.first()).toBeVisible();
    const agedLook = await agedIds.evaluateAll((els) => els.map((el) => ({ link: el.tagName === "A", line: getComputedStyle(el).textDecorationLine, color: getComputedStyle(el).color, ink: getComputedStyle(el.closest("td, th")!).color, size: getComputedStyle(el).fontSize })));
    expect(agedLook.some((l) => l.link), "the demo has an open invoice with a payment").toBe(true);
    for (const l of agedLook) expect({ line: l.line, color: l.color }, "an open invoice number is plain ink").toEqual({ line: "none", color: l.ink });
    expect(new Set(agedLook.map((l) => l.size)).size, "linked and unlinked invoice numbers are the same size").toBe(1);
    // B403 (mockup 02 `td.mono`: "INV-20481" at normal weight): the number is the row's header cell, but not bold
    expect(new Set(await agedIds.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight))), "every aged invoice number at weight 400").toEqual(new Set(["400"]));
    const agedLink = page.getByTestId("aged-invoice").locator("a[href^='/control/merchant/payments/']").first();
    await agedLink.focus();
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    expect(await page.locator("[data-testid='aged-invoice'] a:focus").evaluate((a) => getComputedStyle(a).textDecorationLine), "a focused invoice number is underlined").toBe("underline");
    await expectNoAxeViolations(page, "aging invoice numbers in ink (1440)");
    await expectNoOverflow(page, "aging invoice numbers in ink (1440)");
    await shoot("demo-aging-ink");
    // B317 (Batches in the list style of mockup 02: IDs in plain monospace ink): a batch ID is not an underlined accent
    // link, is never cut, and is underlined on keyboard focus
    await page.goto("/control/merchant/batches");
    const batchIds = page.getByTestId("batch-row").locator("a[href^='/control/merchant/batches/']");
    await expect(batchIds.first()).toBeVisible();
    const batchLook = await batchIds.evaluateAll((as) => as.map((a) => ({ text: a.textContent, line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color, cut: a.scrollWidth > a.clientWidth })));
    for (const l of batchLook) expect({ line: l.line, color: l.color, cut: l.cut }, `${l.text} is plain ink, not cut`).toEqual({ line: "none", color: l.ink, cut: false });
    await batchIds.first().focus();
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    expect(await page.locator("[data-testid='batch-row'] a:focus").evaluate((a) => getComputedStyle(a).textDecorationLine), "a focused batch ID is underlined").toBe("underline");
    await expectNoAxeViolations(page, "batch IDs in ink (1440)");
    await expectNoOverflow(page, "batch IDs in ink (1440)");
    await shoot("demo-batches-ink");
    // B322 (one status pill a row, as mockup 02): every batch's Bank cell is one line, and the table needs no sideways
    // scroll at 1440 px in either theme
    const bankCells = page.getByTestId("batch-bank");
    await expect(bankCells.first()).toBeVisible();
    const bankLook = await bankCells.evaluateAll((els) => els.map((el) => {
      const tops = Array.from(el.children).map((c) => Math.round(c.getBoundingClientRect().top));
      return { text: el.textContent, oneLine: new Set(tops).size === 1, cut: el.scrollWidth > el.clientWidth + 1 };
    }));
    for (const l of bankLook) expect({ oneLine: l.oneLine, cut: l.cut }, `${l.text} on one line, not cut`).toEqual({ oneLine: true, cut: false });
    const batchBox = page.getByRole("columnheader", { name: "Bank", exact: true }).first().locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      expect(await batchBox.evaluate((el) => el.scrollWidth - el.clientWidth), `batches (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
      await shoot(`demo-batches-bank-${theme}`);
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await expectNoAxeViolations(page, "batches bank on one line (1440)");
  }

  // the one form a visitor may send; live chain reads are off in this suite, and the page says so
  await page.goto("/control/merchant/wallets/try");
  await expect(page.getByTestId("try-off-notice")).toContainText("not switched on here yet"); // B277: said before pasting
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
 * v4 P1 follow-up: a visitor does not stop at the menu. From each list they open the first record of the 60-day
 * Kestrelbay world (./sample-company.ts builds it through the console's own code path): a payment (its detail panel,
 * then the full payment page), an exception, a settlement batch, and an upload when the sample has one (it has none:
 * its data arrives through the adapters, not files). Each opens in the demo session with the strip, a heading and no
 * error page, passes axe and has no sideways scroll, and nothing is written.
 */
test("Explore the demo workspace: the first record of each list opens, read only", async ({ page }, info) => {
  test.setTimeout(300_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await openDemo(page);
  const notice = page.getByTestId("public-demo-notice");
  // Read the Overview to the end before leaving it: going straight to Transactions cancelled the Overview's still
  // streaming answer, and Node then logged "controller[kState].transformAlgorithm is not a function" (CI, #633, phone)
  await page.waitForLoadState("load");
  await expect(notice).toBeVisible();
  const firstHref = (sel: string) => page.locator(sel).first().getAttribute("href", { timeout: 10_000 }).catch(() => null);
  const check = async (href: string, name: string) => {
    const res = await page.goto(href);
    expect(res!.status(), href).toBe(200);
    await expect(notice, href).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first(), href).toBeVisible();
    await expect(page.getByRole("heading", { name: /went wrong|not found/i }), href).toHaveCount(0);
    await expectNoAxeViolations(page, `demo ${href}`);
    await expectNoOverflow(page, `demo ${href}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-record-${name}.jpg`, type: "jpeg", quality: 80 });
  };

  await page.goto("/control/merchant/payments");
  // B288 (mockup 02): newest first, so the first page shows the latest payments, not the oldest of 60 days
  const times = await page.getByTestId("payment-time").evaluateAll((els) => els.map((el) => el.getAttribute("datetime") ?? ""));
  expect(times.length, "the first page lists timed payments").toBeGreaterThan(10);
  expect(times, "the Transactions list is newest first").toEqual([...times].sort().reverse());
  // B278 (mockup 02): a Status chip may wrap between words but never splits one ("Matche / d" at 1440 px)
  const chips = page.locator("main [class*='txStatus']");
  await expect(chips.first()).toBeVisible();
  const split = await chips.evaluateAll((els) => els.flatMap((el) => {
    const out: string[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.parentElement?.closest(".sr-only")) continue;
      const text = n.textContent ?? "";
      for (const m of text.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(n, m.index!); r.setEnd(n, m.index! + m[0].length);
        const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
        if (tops.size > 1) out.push(m[0]);
      }
    }
    return out;
  }));
  expect(split, "status words split across lines").toEqual([]);
  // B290 (mockup 02): a shortened address in From or To stays on one line ("TYW97o… / GwxU" broke at its ellipsis)
  const brokenAddr = await page.locator("[data-testid='payment-to'] [aria-hidden='true'], [data-testid='payment-from'] [aria-hidden='true']").evaluateAll((els) =>
    els.filter((el) => new Set([...el.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size > 1).map((el) => el.textContent));
  expect(brokenAddr, "shortened addresses split across lines").toEqual([]);
  // B309 (mockup 02: "Lumen Retail", "Collections – Base", "Matched", one line a row): at 1440 px a status chip, a
  // customer and a wallet name each sit on one line; a cut name ends in "…" and keeps the full name on hover
  if (size === 1440) {
    const lines = (sel: string) => page.locator(sel).evaluateAll((els) => els.flatMap((el) => {
      const r = document.createRange(); r.selectNodeContents(el);
      const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0).map((x) => Math.round(x.top)));
      return tops.size > 1 ? [`${(el.textContent ?? "").trim()}: ${tops.size}`] : [];
    }));
    expect(await lines("main [class*='txStatus'] > *:not(.sr-only)"), "status chips on more than one line at 1440 px").toEqual([]);
    // B395 (mockup 02, design source `.st` / `.sd`): a Status chip is a tinted tag with 4 px corners and no outline,
    // its words after a 6 px dot in the text colour
    const chipLook = await page.locator("main [class*='txStatus'] > [class*='chip']").evaluateAll((els) => els.map((el) => {
      const c = getComputedStyle(el), d = getComputedStyle(el, "::before");
      return { radius: c.borderTopLeftRadius, outline: c.borderTopColor === "rgba(0, 0, 0, 0)", dot: d.content !== "none" && d.width === "6px" && d.backgroundColor === c.color, tinted: c.backgroundColor !== "rgba(0, 0, 0, 0)" };
    }));
    expect(chipLook.length, "status chips shown").toBeGreaterThan(0);
    for (const l of chipLook) expect(l, "status chip as mockup 02").toEqual({ radius: "4px", outline: true, dot: true, tinted: true });
    for (const id of ["payment-from-payer", "payment-to-label"]) {
      const names = page.getByTestId(id);
      // the demo names its customers; it keeps no wallet names (B202), so To shows addresses there
      if (id === "payment-from-payer") expect(await names.count(), `${id} shown`).toBeGreaterThan(0);
      expect(await names.evaluateAll((els) => els.filter((el) => el.getClientRects().length > 1 || el.getBoundingClientRect().height > 24).map((el) => el.textContent)), `${id} on more than one line at 1440 px`).toEqual([]);
      expect(await names.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth && !(el.getAttribute("title") ?? "").startsWith((el.firstChild?.textContent ?? "").trim())).length), `a cut ${id} keeps its full name on hover`).toBe(0);
    }
  }
  // B319 (list style of mockup 02: IDs in plain monospace ink): on Pilot metrics a sampled payment is not an accent
  // link, is never cut, and is underlined on keyboard focus
  await page.goto("/control/merchant/pilot");
  const pilotIds = page.getByTestId("pilot-sample-row").locator("a[href^='/control/merchant/payments/']");
  await expect(pilotIds.first()).toBeVisible();
  const pilotLook = await pilotIds.evaluateAll((as) => as.map((a) => ({ text: a.textContent, line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("td, th")!).color, cut: a.scrollWidth > a.clientWidth })));
  for (const l of pilotLook) expect({ line: l.line, color: l.color, cut: l.cut }, `${l.text} is plain ink, not cut`).toEqual({ line: "none", color: l.ink, cut: false });
  await pilotIds.first().focus();
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
  expect(await page.locator("[data-testid='pilot-sample-row'] a:focus").evaluate((a) => getComputedStyle(a).textDecorationLine), "a focused payment ID is underlined").toBe("underline");
  await expectNoAxeViolations(page, "pilot IDs in ink");
  await expectNoOverflow(page, "pilot IDs in ink");
  // B282: Settlement batches comes in pages of 50 (the demo has over 100; a phone showed every one in a single page)
  await page.goto("/control/merchant/batches");
  const pager = page.getByRole("navigation", { name: "Pages of Settlement batches" });
  await expect(pager).toContainText(/Page 1 of \d+/);
  await expect(page.getByTestId("batch-row")).toHaveCount(50);
  await pager.getByRole("button", { name: "Next" }).click();
  await expect(pager).toContainText(/Page 2 of \d+/);
  await expect(page.getByTestId("batch-row").first()).toBeVisible();
  // the same check on the Close page's "Open exceptions by type" (Type and Owner were one letter a line at 1440 px)
  await page.goto("/control/merchant/month-end");
  const cells = page.locator("[data-testid='exceptions-by-type'] tbody th, [data-testid='exceptions-by-type'] tbody td:last-child");
  await expect(cells.first()).toBeVisible();
  const splitClose = await cells.evaluateAll((els) => els.flatMap((el) => {
    const out: string[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (const m of (n.textContent ?? "").matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(n, m.index!); r.setEnd(n, m.index! + m[0].length);
        if (new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size > 1) out.push(m[0]);
      }
    }
    return out;
  }));
  expect(splitClose, "Close page type and owner words split across lines").toEqual([]);
  // B318 (list style of mockup 01 "Exceptions by type": "Underpayment" in plain ink): on Close each type is not an
  // underlined accent link, and is underlined on keyboard focus
  const closeTypes = page.locator("[data-testid='exceptions-by-type'] tbody th a");
  const closeLook = await closeTypes.evaluateAll((as) => as.map((a) => ({ text: a.textContent, line: getComputedStyle(a).textDecorationLine, color: getComputedStyle(a).color, ink: getComputedStyle(a.closest("th")!).color })));
  expect(closeLook.length).toBeGreaterThan(0);
  for (const l of closeLook) expect({ line: l.line, color: l.color }, `${l.text} is plain ink`).toEqual({ line: "none", color: l.ink });
  await closeTypes.first().focus();
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
  expect(await page.locator("[data-testid='exceptions-by-type'] tbody th a:focus").evaluate((a) => getComputedStyle(a).textDecorationLine), "a focused type is underlined").toBe("underline");
  await expectNoAxeViolations(page, "Close types in ink");
  await expectNoOverflow(page, "Close types in ink");
  // and the table fits its card: no sideways scroll for the Owner column at 1440 px (the share bar was 30% wide)
  if ((page.viewportSize()?.width ?? 0) >= 1400) {
    const fits = await page.locator("[role='region'][aria-label='Open exceptions by type']").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(fits, "Open exceptions by type scrolls sideways at 1440 px").toBeLessThanOrEqual(1);
  }
  // B281 (mockup 04): the workbench's count stays with its words; "30" was left beside the title at 390 px with
  // "unmatched payments" on the next line
  await page.goto("/control/merchant/reconciliation");
  const phrases = page.getByTestId("workbench-count").locator(":scope > span");
  await expect(phrases).toHaveCount(2);
  // measured only once the title is laid out, so neither check can pass on an empty box (both read 0 before it)
  await expect(phrases.first()).toBeVisible();
  const broken = await phrases.evaluateAll((els) => els.filter((el) => new Set([...el.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size > 1).map((el) => el.textContent));
  expect(broken, "a workbench count split from its words").toEqual([]);
  // B283: a count that wraps under the title starts flush with it (no 6 px indent on the phone)
  const box = await phrases.first().evaluate((el) => {
    const h1 = el.closest("h1")!;
    const title = h1.firstElementChild!.getBoundingClientRect();
    const first = el.getBoundingClientRect();
    return { width: title.width, wrapped: first.top >= title.bottom - 2, indent: Math.round(first.left - h1.getBoundingClientRect().left) };
  });
  expect(box.width, "the workbench title has no size").toBeGreaterThan(0);
  const indent = box.wrapped ? box.indent : 0;
  expect(indent, "a wrapped workbench count is indented").toBe(0);
  await page.goto("/control/merchant/payments");
  const panel = await firstHref("main a[href*='open=']");
  expect(panel, "a payment row opens its detail panel").toBeTruthy();
  await check(panel!, "payment-panel");
  const full = await firstHref("a[aria-label='Open the full payment page']");
  expect(full, "the panel links the full payment page").toMatch(/^\/control\/merchant\/payments\/[^/?#]+$/);
  await check(full!, "payment");

  for (const [list, prefix, name, required] of [
    ["/control/merchant/exceptions", "/control/merchant/exceptions/", "exception", true],
    ["/control/merchant/batches", "/control/merchant/batches/", "batch", true],
    ["/control/merchant/uploads", "/control/merchant/uploads/", "upload", false],
  ] as const) {
    const res = await page.goto(list);
    expect(res!.status(), list).toBe(200);
    const href = await firstHref(`main a[href^='${prefix}']`);
    if (required) expect(href, `${list} lists a record`).toBeTruthy();
    if (href) await check(href, name);
  }

  // B204 (mockup 04): with the 60-day world's long token names the workbench's payments list still fits its card at
  // 1440 px, so the Amount column is never cut off behind a sideways scroll
  if (size === 1440) {
    // B213 (mockup 05 "Lumen Retail · INV-20481"): an exception on an invoice names the invoice's customer before it
    await page.goto("/control/merchant/exceptions?status=all");
    await expect(page.getByTestId("exception-customer").filter({ hasText: "(sample)" }).first()).toBeVisible();
    // B215 (mockup 05 "0x5c1d…a903 · Base"): a receipt no invoice claims is named by its sender and network, never its hash
    const sender = page.getByTestId("exception-sender").first();
    // B216: or by the customer that sender already paid; either way the transaction hash is only in the title
    await expect(sender).toHaveText(/^(\S{1,6}…\S{4}|\S{1,12}|Sender not on file|.+\(sample\)) · \S/);
    const hash = /Transaction (\S+)\.$/.exec((await sender.getAttribute("title")) ?? "")?.[1];
    expect(hash, "the title names the transaction").toBeTruthy();
    expect(await sender.innerText()).not.toContain(hash!.slice(0, 6));
    // B294 (mockup 05 "Sender not on file · Tron"): a look-alike sender's exception names its sender and chain, not "No invoice"
    const lookAlike = page.getByRole("row").filter({ hasText: "Look-alike address" }).first();
    await expect(lookAlike.getByTestId("exception-sender")).toHaveText(/^\S{1,6}…\S{4} · \S/);
    await expect(page.getByRole("cell", { name: "No invoice", exact: true })).toHaveCount(0);
    if (dir) { await sender.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${size}-demo-exceptions-sender.jpg`, type: "jpeg", quality: 80 }); }
    await expectNoOverflow(page, "exceptions with customers (1440)");
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-exceptions-customer.jpg`, type: "jpeg", quality: 80 });
    await page.goto("/control/merchant/reconciliation");
    await expect(page.getByTestId("wb-payment").first()).toBeVisible();
    // B206 (mockup 04): the payments name their counterparty, or say "Unknown" beside the address
    const pays = page.getByTestId("unmatched-payments");
    await expect(pays.getByRole("columnheader", { name: "Counterparty", exact: true })).toBeVisible();
    await expect(pays.getByTestId("wb-payment").first()).toContainText(/\S/);
    // B303 (mockup 04 Suggested matches "Unknown · 7Hq2…mF4k · 1,260.00"): a suggestion's payment keeps its sender on
    // one line and wraps only before its amount ("Unknown ·" / address / "· 140.75 USDC" sat on three lines)
    const sugPays = page.getByTestId("wb-suggestion-payment");
    expect(await sugPays.count()).toBeGreaterThan(0);
    const lines = await sugPays.evaluateAll((cells) => cells.map((c) => [...c.children].map((part) => new Set([...part.getClientRects()].map((r) => Math.round(r.top))).size)));
    expect(lines.filter((parts) => parts.length !== 2 || parts.some((n) => n !== 1)), "a suggestion's sender or amount broken across lines").toEqual([]);
    // B305 (mockup 04 Reason "Sender wallet on file · outside tolerance"): a suggestion's reason is a few words joined by
    // " · " on at most two lines; the full sentence stays for hover and screen readers
    const reasons = page.getByTestId("wb-suggestion-reason");
    expect(await reasons.count()).toBeGreaterThan(0);
    const shown = await reasons.evaluateAll((cells) => cells.map((c) => {
      const words = c.querySelector('[aria-hidden="true"]') as HTMLElement | null, h = words ? parseFloat(getComputedStyle(words).lineHeight) : 0;
      return { text: words?.textContent ?? "", lines: words && h ? Math.round(words.getBoundingClientRect().height / h) : 0, full: c.getAttribute("title") ?? "", sr: c.querySelector(".sr-only")?.textContent ?? "" };
    }));
    for (const r of shown) {
      expect(r.text, "a short reason").not.toMatch(/\.\s|\.$/);
      expect(r.lines, `"${r.text}" on at most two lines`).toBeLessThanOrEqual(2);
      expect(r.full.length, "the full sentence on hover").toBeGreaterThan(r.text.length);
      expect(r.sr, "the full sentence for screen readers").toBe(r.full);
    }
    if (dir) for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.locator('section[aria-labelledby="wb-sug"]').screenshot({ path: `${dir}/${size}-demo-workbench-reasons-${theme}.jpg`, type: "jpeg", quality: 80 });
    }
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    // B205 (mockup 04): the open invoices name their customer and due date, as on the Invoices screen
    const inv = page.getByTestId("open-invoices");
    for (const h of ["Invoice", "Customer", "Open amount", "Due"]) await expect(inv.getByRole("columnheader", { name: h, exact: true })).toBeVisible();
    await expect(inv.getByTestId("wb-invoice").filter({ hasText: "(sample)" }).first()).toBeVisible();
    // B404 (mockup 04 `.lbl{font-weight:500}`: "Lumen Retail"): an invoice's customer, and a payment's known counterparty,
    // at weight 500; an unknown sender's address stays plain
    const custWeights = await inv.getByTestId("wb-invoice").evaluateAll((rows) => rows.map((r) => r.querySelector("th + td span")).filter((x) => x && !x.className.includes("muted")).map((x) => getComputedStyle(x!).fontWeight));
    expect(custWeights.length, "the demo's open invoices name a customer").toBeGreaterThan(0);
    expect(new Set(custWeights), "every customer at weight 500").toEqual(new Set(["500"]));
    const knownWeights = await pays.getByTestId("wb-payment").evaluateAll((rows) => rows.map((r) => r.querySelector("th > span[title*=' before']")).filter(Boolean).map((x) => getComputedStyle(x!).fontWeight));
    for (const wgt of knownWeights) expect(wgt, "a known counterparty at weight 500").toBe("500");
    // B308 (mockup 04 "Lumen Retail", "Unknown · 0x5c1d…a903"): a payment's counterparty and an invoice's customer stay
    // on one line ("Quillharrow" / "(sample)" sat on two); a long name ends in "…" with the full name on hover, and
    // both cards still fit without sideways scroll
    for (const [card, rowId] of [[pays, "wb-payment"], [inv, "wb-invoice"]] as const) {
      const names = await card.getByTestId(rowId).evaluateAll((rows) => rows.map((r) => {
        const cell = r.querySelector(r.getAttribute("data-testid") === "wb-payment" ? "th" : "th + td") as HTMLElement;
        const range = document.createRange(); range.selectNodeContents(cell);
        // mixed fonts ("Unknown ·" and a monospace address) sit a pixel or two apart on one line: a new line is 8 px lower
        const tops = [...range.getClientRects()].filter((x) => x.width > 0).map((x) => x.top);
        const lines = tops.length ? Math.round((Math.max(...tops) - Math.min(...tops)) / 8) + 1 : 0;
        const cut = [...cell.querySelectorAll<HTMLElement>("[title]")].filter((e) => e.scrollWidth > e.clientWidth);
        return { text: cell.textContent ?? "", lines, hoverOk: cut.every((e) => (e.getAttribute("title") ?? "").trim().length > 0) };
      }));
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => n.lines !== 1).map((n) => n.text), `${rowId}: a name on more than one line`).toEqual([]);
      expect(names.filter((n) => !n.hoverOk).map((n) => n.text), `${rowId}: a cut name keeps its full name on hover`).toEqual([]);
      if (size === 1440) expect(await card.locator("div[class*='scroller']").first().evaluate((el) => el.scrollWidth - el.clientWidth), `${rowId}: card fits at 1440 px`).toBeLessThanOrEqual(0);
    }
    // B287 (mockup 04 "Suggested 0.82 · 0.74"): with nothing picked, open invoices a suggestion names already show its
    // confidence; pressing one fills the selection bar with that payment and that invoice, and saves nothing
    const band = inv.getByTestId("wb-invoice-suggested").first();
    await expect(band).toBeVisible();
    expect(await inv.getByTestId("wb-invoice-suggested").count()).toBeGreaterThan(1);
    const named = /suggestion for ([^\s:]+)/.exec((await band.getAttribute("aria-label")) ?? "")?.[1];
    await band.click();
    await expect(page.getByTestId("selection-bar")).toContainText(named!);
    await expect(page.getByTestId("selection-bar")).not.toContainText("Pick a payment and one or more invoices");
    // the payment list scrolls inside its card (windowed), so the picked row may be out of view: the bar names it instead
    await expect(page.getByTestId("selection-bar")).not.toContainText(/Selected payment\s*None/);
    await expectNoAxeViolations(page, "workbench suggestion picked (1440)");
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-workbench-suggested.jpg`, type: "jpeg", quality: 80 });
    await page.reload();
    // B207 (mockup 04): Customer and Due filters narrow the open invoices in the browser only (a visitor writes nothing)
    const due = page.getByTestId("wb-due"), rows = inv.getByTestId("wb-invoice");
    await expect(due.locator("option")).toHaveText(["Any", "Past due", "Due in the next 7 days", "Due later", "No due date"]);
    const before = await rows.count();
    let some = false;
    for (const label of ["Past due", "Due in the next 7 days", "Due later", "No due date"]) {
      await due.selectOption({ label });
      if (await rows.count()) some = true; else await expect(inv).toContainText("No invoice fits this filter.");
    }
    expect(some, "some open invoice falls in a Due group").toBe(true);
    await due.selectOption({ label: "Any" });
    await expect(rows).toHaveCount(before);
    const customer = page.getByTestId("wb-customer");
    const name = (await customer.locator("option").nth(1).innerText()).trim();
    await customer.selectOption({ label: name });
    for (const row of await rows.all()) await expect(row).toContainText(name);
    await expectNoAxeViolations(page, "workbench filtered (1440)");
    await customer.selectOption({ label: "Any" });
    const who = page.getByTestId("wb-counterparty");
    if (await who.locator("option", { hasText: "Unknown sender" }).count()) {
      await who.selectOption({ label: "Unknown sender" });
      for (const row of await pays.getByTestId("wb-payment").all()) await expect(row).toContainText("Unknown ·");
      await who.selectOption({ label: "Any" });
    }
    for (const id of ["unmatched-payments", "open-invoices"]) {
      const wide = await page.getByTestId(id).evaluate((sec) => [...sec.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && !e.classList.contains("sr-only")
        // B354: the table's row count for screen readers (B348) is a 1 px hidden box by design, not a box that scrolls
        && e.clientWidth > 1
        // B308: a name cut with "…" (full name on hover) is meant to be clipped, not a box that scrolls
        && getComputedStyle(e).textOverflow !== "ellipsis").length);
      expect(wide, `${id} scrolls sideways at 1440 px`).toBe(0);
    }
  }
  expect((await owner(`select 1 from audit_events where actor_user_id = 'svc-demo-visitor'`)).length).toBe(0); // it wrote nothing
});

// B270: a payment sent to a look-alike of an invoice's deposit address (address poisoning) shows the calm safety alert
// with the chain's own fields on its exception page, as a visitor sees it; nothing written
test("Explore the demo workspace: a look-alike of the payer in the history shows the safety alert", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await openDemo(page);
  await page.goto(`/control/merchant/exceptions?status=all&type=${encodeURIComponent("M1.identity.address_poisoning")}`);
  const link = page.locator("main a[href^='/control/merchant/exceptions/EX-']").first();
  await expect(link).toBeVisible();
  await page.goto((await link.getAttribute("href"))!);
  const alert = page.getByTestId("exception-safety");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("Clearline never resolves this automatically.");
  for (const label of ["Network", "Token contract", "Transaction", "From", "To"]) await expect(alert.getByText(label, { exact: true })).toBeVisible();
  // B271: the real payer it imitates, beside the look-alike, read from the workspace's own transfers
  for (const label of ["Look-alike address", "Known address"]) await expect(alert.getByText(label, { exact: true })).toBeVisible();
  await expect(alert).toContainText("starts and ends like your known address");
  await expect(page.getByTestId("public-demo-notice")).toBeVisible();
  await expectNoAxeViolations(page, "demo address-poisoning exception");
  await expectNoOverflow(page, "demo address-poisoning exception");
  if (dir) await page.screenshot({ path: `${dir}/${size}-demo-address-poisoning.jpg`, type: "jpeg", quality: 80, fullPage: false });
  expect((await owner(`select 1 from audit_events where actor_user_id = 'svc-demo-visitor'`)).length).toBe(0);
});

test("Explore the demo workspace: the guided tour on the Overview leads to a real page at every stop", async ({ page }, info) => {
  test.setTimeout(300_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await openDemo(page);
  await page.goto("/control/merchant/overview");
  // B273: seven stops (B276 added the journal), in order, each a filtered page of this workspace
  const tour = page.getByTestId("sample-tour");
  // a visitor who lands at the top is told the tour is there; B360 (mockup 01): on the crumb line, above the title, so
  // the cards follow the title with no row between them
  await expect(page.getByTestId("tour-jump")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: /^Overview/ })).toBeVisible();
  const jump = (await page.getByTestId("tour-jump").boundingBox())!;
  const h1 = (await page.getByRole("heading", { level: 1, name: /^Overview/ }).boundingBox())!;
  expect(jump.y + jump.height, "the tour link sits above the title, on the crumb line").toBeLessThanOrEqual(h1.y + 2);
  await page.getByTestId("tour-jump").click();
  await expect(tour).toBeInViewport({ ratio: 0.1 });
  await expect(page.getByRole("heading", { name: "Guided tour", level: 2 })).toBeVisible();
  const keys = ["matched", "exceptions", "poisoning", "workbench", "journal", "report", "wallet"];
  await expect(tour.locator("li")).toHaveCount(keys.length);
  await expectNoAxeViolations(page, "demo overview guided tour");
  await expectNoOverflow(page, "demo overview guided tour");
  await expect(page.getByTestId("tour-wallet")).toContainText("Not switched on here yet"); // B277: live reads are off in this suite
  if (dir) { await tour.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${size}-demo-guided-tour.jpg`, type: "jpeg", quality: 80 }); }
  // the light theme (the toggle) passes axe too
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await page.waitForTimeout(600); // the buttons' colour transition (--cl-dur) ends before axe reads the colours
  await expectNoAxeViolations(page, "demo overview guided tour, light");
  if (dir) await page.screenshot({ path: `${dir}/${size}-demo-guided-tour-light.jpg`, type: "jpeg", quality: 80 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  const hrefs = await Promise.all(keys.map((k) => page.getByTestId(`tour-${k}`).getByRole("link").getAttribute("href")));
  for (const [i, href] of hrefs.entries()) {
    const res = await page.goto(href!);
    expect(res!.status(), href!).toBe(200);
    await expect(page.getByTestId("public-demo-notice"), href!).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first(), href!).toBeVisible();
    await expect(page.getByRole("heading", { name: /went wrong|not found/i }), href!).toHaveCount(0);
    // the stops that promise records show at least one
    if (keys[i] === "matched") await expect(page.locator("main a[href^='/control/merchant/payments/'], main a[href*='open=']").first()).toBeVisible();
    if (keys[i] === "journal") await expect(page.getByTestId("journal-line").first()).toBeVisible();
    if (keys[i] === "poisoning") await expect(page.locator("main a[href^='/control/merchant/exceptions/EX-']").first()).toBeVisible();
  }
  expect((await owner(`select 1 from audit_events where actor_user_id = 'svc-demo-visitor'`)).length).toBe(0);
});

// B286 (mockup 07-developers-dark): the demo's Developers page shows the fixed, labelled example of the sample company
// (three keys, two endpoints, recent deliveries) with no button that makes, changes, removes or downloads anything.
test("Explore the demo workspace: Developers shows the read-only example of mockup 07", async ({ page }, info) => {
  test.setTimeout(180_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await openDemo(page);
  await expect(page.locator('a[href="/control/merchant/developers"]').first()).toBeAttached();
  await page.goto("/control/merchant/developers");
  await expect(page.getByTestId("public-demo-notice")).toBeVisible();
  await expect(page.getByTestId("developers-sample-label")).toContainText("not real");
  await expect(page.getByTestId("api-key-row")).toHaveCount(3);
  // B391 (mockup 07: "12 Nov 2026 · AK"): Created on one line, the creator's full name kept for screen readers
  await expect(page.getByTestId("api-key-created").first()).toHaveText(/^\d{4}-\d{2}-\d{2} · SA\s*Sample admin \(fictional\)$/);
  const keyLines = await page.getByTestId("api-key-created").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight || "18"))));
  expect(keyLines, "Created on one line").toEqual([1, 1, 1]);
  // B390 (mockup 07): Name, Key, Scopes, Created, Last used, Expires; no Status column (every example key works)
  const keyHeads = await page.getByRole("region", { name: "API keys table" }).locator("thead th").allInnerTexts();
  expect(keyHeads.map((h) => h.trim()), "API keys columns as mockup 07").toEqual(["Name", "Key", "Scopes", "Created", "Last used", "Expires"]);
  await expect(page.getByTestId("webhook-row")).toHaveCount(2);
  await expect(page.getByTestId("webhook-try")).toHaveCount(5);
  // B306 (mockup 07: "10:14:31" on one line): each try's time is one line; the shared day, if any, is in the card head
  await expect(page.getByTestId("webhook-tries-head")).toHaveText(/^\d+ tr(y|ies) · (\d{1,2} [A-Z][a-z]{2} \d{4}, )?UTC$/);
  const timeLines = await page.getByTestId("webhook-try-time").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight || "18"))));
  expect(timeLines, "each delivery time on one line").toEqual([1, 1, 1, 1, 1]);
  const lastPad = await page.getByTestId("webhook-try").first().locator("td").last().evaluate((td) => getComputedStyle(td).paddingRight);
  expect(lastPad, "Attempt keeps the card's inner margin").toBe("14px");
  await expect(page.getByTestId("dev-tab-keys")).toContainText("3");
  for (const id of ["create-key", "add-webhook", "export-api-keys-csv", "export-webhook-endpoints-csv", "export-webhook-deliveries-csv", "api-keys-note"]) await expect(page.getByTestId(id), id).toHaveCount(0);
  await expect(page.locator("main").getByText(/^(Rotate|Revoke|Remove)$/)).toHaveCount(0);
  await expect(page.locator("main")).toContainText("cl_test_4f2a••••••••••••9c1e");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await page.waitForTimeout(600); // the buttons' colour transition (--cl-dur) ends before axe reads the colours
    await expectNoAxeViolations(page, `demo developers ${theme}`);
    await expectNoOverflow(page, `demo developers ${theme}`);
    // B298 (mockup 07): at 1440 px an endpoint's address stays on one line (".../hooks/clearli / ne" broke inside a word)
    // and both webhook tables still fit their cards with no sideways scroll
    if (size === 1440) {
      const urlLines = await page.getByTestId("webhook-row").locator("td:first-child, th:first-child").evaluateAll((cells) => cells.map((c) => {
        const tops = new Set<number>();
        const r = document.createRange(); r.selectNodeContents(c);
        for (const rect of r.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top / 4));
        return `${c.textContent?.trim()}: ${tops.size}`;
      }));
      expect(urlLines.length, "the endpoints table has rows").toBe(2);
      for (const l of urlLines) expect(l, `an endpoint's address is on one line (${theme})`).toMatch(/: 1$/);
      for (const name of ["Webhook endpoints table", "Recent deliveries table"]) {
        const box = page.getByRole("region", { name, exact: true });
        expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `${name} (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
        // B327: the table's own scroller inside that region, which scrolled 14 px and cut "24 h success"
        expect(await box.locator("table").first().evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth), `${name} (${theme}): the table itself needs no sideways scroll`).toBeLessThanOrEqual(0);
      }
      const cut = await page.getByTestId("webhook-row").first().locator("[title^='https://']").count();
      expect(cut, "a long endpoint address keeps its whole value in its title").toBe(1);
    }
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-developers-${theme}.png`, fullPage: true });
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  // the Logs tab is not a dead end in the demo: the example requests, labelled, no export
  await page.getByTestId("dev-tab-logs").click();
  await expect(page).toHaveURL(/\/developers\/logs$/);
  await expect(page.getByTestId("developers-sample-label")).toContainText("not real");
  await expect(page.getByTestId("api-log-row")).toHaveCount(6);
  for (const id of ["api-logs-note", "export-api-logs-csv"]) await expect(page.getByTestId(id), id).toHaveCount(0);
  await expectNoAxeViolations(page, "demo developers logs");
  await expectNoOverflow(page, "demo developers logs");
  if (dir) await page.screenshot({ path: `${dir}/${size}-demo-developers-logs-dark.png`, fullPage: true });
});

// B302 (brief "a plain-English reason on every match", mockup 03 Match step): a payment the engine held (an exception)
// says why in the engine's own words on the Lineage tab and the Match tab, not only "Rule M5….".
test("Explore the demo workspace: a held payment's lineage says why in plain words", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/control/sign-in");
  await openDemo(page);
  await page.goto("/control/merchant/payments");
  await page.getByTestId("payment-tab-exception").click();
  await page.waitForLoadState("load");
  const href = await page.locator("main a[href*='open=']").first().getAttribute("href");
  expect(href, "the demo lists an exception").toBeTruthy();
  await page.goto(href!);
  const step = page.getByTestId("tx-panel").getByTestId("lineage-match");
  await expect(step).toContainText("Exception");
  const first = (await step.locator("p").nth(2).textContent())!.trim();
  expect(first, "the first detail line is a plain reason, not a rule code").not.toMatch(/^Rule /);
  expect(first.length).toBeGreaterThan(20);
  // B408 (mockup 03): in the Chain event and Normalized transfer lines only the hash, base units and contract are in the code font
  const fonts = await page.getByTestId("tx-panel").evaluate((panel) => ["chain", "normalized"].map((k) => {
    const p = panel.querySelector(`[data-testid="lineage-${k}"] p:nth-of-type(3)`)!;
    return { line: /mono/i.test(getComputedStyle(p).fontFamily), mono: [...p.querySelectorAll("span")].filter((x) => /mono/i.test(getComputedStyle(x).fontFamily)).length };
  }));
  expect(fonts, "fact lines: text font, with the codes in the code font").toEqual([{ line: false, mono: 1 }, { line: false, mono: 2 }]);
  // B408: the v4 shell has no --mono, so these styles fell back to the text font; the raw event is in the code font too
  expect(await page.getByTestId("tx-raw-event-json").evaluate((x) => getComputedStyle(x).fontFamily), "raw event font").toMatch(/mono/i);
  // B311 (mockup 03 RAW EVENT): a long hash or address starts beside its key and wraps under it, never at the box's left edge
  const raw = page.getByTestId("tx-raw-event-json");
  expect(JSON.parse((await raw.textContent())!).event, "the raw event is still exactly the JSON").toBe("Transfer");
  const lines = await raw.evaluate((pre) => [...pre.children].map((el) => {
    const text = el.textContent!, colon = text.indexOf('": ');
    const at = (i: number) => { const r = document.createRange(); r.setStart(el.firstChild!, i); r.setEnd(el.firstChild!, i + 1); return r.getBoundingClientRect(); };
    const rects = [...(() => { const r = document.createRange(); r.selectNodeContents(el); return r.getClientRects(); })()].filter((x) => x.width > 0);
    const tops = [...new Set(rects.map((x) => Math.round(x.top)))];
    const startLeft = at(text.search(/\S/)).left;
    return { text: text.trim().slice(0, 12), valueBesideKey: colon < 0 || Math.abs(at(colon + 3).top - at(0).top) < 2,
      hangs: rects.every((x) => Math.round(x.top) === tops[0] || x.left > startLeft + 2) };
  }));
  expect(lines.length, "one block per JSON line").toBeGreaterThan(8);
  for (const l of lines) expect(l, `raw event line ${l.text}`).toEqual({ text: l.text, valueBesideKey: true, hangs: true });
  await page.getByTestId("tx-tab-match").click();
  await expect(page.getByTestId("match-reason")).toContainText(first);
  await expectNoAxeViolations(page, "held payment lineage");
  await expectNoOverflow(page, "held payment lineage");
});
