import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, signOut } from "./helpers";
import { MERCHANT_PAGES, reconciledDemo } from "./setup";

/* axe-core with 0 violations on every merchant page for three roles, keyboard reachability, and no horizontal overflow at 390, 1280 and 1440 px. */

test("every merchant page: 0 axe violations as Payment Operations, Finance and an Approver", async ({ page }, info) => {
  test.setTimeout(600_000);
  await reconciledDemo(page, info);
  for (const who of ["ops@straits-demo.example", "finance@straits-demo.example", "approver@straits-demo.example"]) {
    await signIn(page, who, info);
    for (const path of MERCHANT_PAGES) {
      await page.goto(path);
      await expect(page.getByTestId("demo-label")).toHaveText("Test mode · illustrative data");
      await expectNoAxeViolations(page, `${path} as ${who}`);
    }
    await signOut(page);
  }
  await signIn(page, "approver@straits-demo.example", info);
  await page.goto("/control/merchant/payments/BK-99999");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/not found/i);
  await expectNoAxeViolations(page, "not found");
});

test("keyboard: the skip link and every control of the approval form are reachable with Tab", async ({ page }, info) => {
  test.setTimeout(300_000);
  await signIn(page, "approver@straits-demo.example", info);
  await page.goto("/control/merchant/approvals");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Approvals");
  const seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    seen.add(await page.evaluate(() => { const e = document.activeElement as HTMLElement | null; return e ? `${e.tagName}:${e.getAttribute("name") ?? ""}:${(e.textContent ?? "").trim().slice(0, 40)}` : ""; }));
  }
  const all = [...seen].join("\n");
  expect(all).toMatch(/A::Skip to content/);
  expect(all).toMatch(/TEXTAREA:reason/);
  expect(all).toMatch(/BUTTON:decision:Approve version 1/);
  expect(all).toMatch(/BUTTON:decision:Reject/);
});

test("no horizontal overflow at 390, 1280 and 1440 px", async ({ page }, info) => {
  test.setTimeout(600_000);
  await signIn(page, "finance@straits-demo.example", info);
  for (const width of [390, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of MERCHANT_PAGES) {
      await page.goto(path);
      await expectNoOverflow(page, `${path} at ${width}px`);
    }
  }
});

// Step 12 quality gate (spec §12 "200%/400% zoom"): 400% zoom of a 1280 px window is a 320 CSS px viewport (WCAG 2.2
// 1.4.10 Reflow). Every merchant page must read without horizontal scrolling there; wide tables scroll inside their
// own focusable region, which expectNoOverflow allows.
test("reflow at 400% zoom: no horizontal overflow at 320 px", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one viewport sweep is enough");
  test.setTimeout(600_000);
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await page.setViewportSize({ width: 320, height: 256 });
  for (const path of MERCHANT_PAGES) {
    await page.goto(path);
    await expectNoOverflow(page, `${path} at 320px (400% zoom)`);
  }
});

// Step 12 quality gate (spec §12 "high-contrast checks"): Windows High Contrast is forced-colours mode. The browser
// drops author backgrounds and box-shadows, so (1) every focus ring must be an outline, not a shadow, and (2) the
// CompletenessMeter's background-only bar must keep a visible fill (tests/forced-colors.test.ts checks the CSS).
test("high contrast (forced colours): focus rings stay visible and the completeness bar keeps its fill", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one sweep is enough");
  test.setTimeout(600_000);
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await page.emulateMedia({ forcedColors: "active" });
  expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
  for (const path of MERCHANT_PAGES) {
    await page.goto(path);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const f = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement | null;
        if (!e || e === document.body) return null;
        const s = getComputedStyle(e);
        return { what: `${e.tagName} ${(e.textContent ?? "").trim().slice(0, 30)}`, style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      });
      if (!f) continue;
      expect(f.style !== "none" && f.width >= 1, `no visible focus ring in forced colours on ${path}: ${f.what}`).toBe(true);
    }
  }
  await page.goto("/control/merchant/month-end?entity=ENT-SG-02&month=2026-11");
  const fills = await page.evaluate(() => {
    const canvas = getComputedStyle(document.body).backgroundColor;
    return [...document.querySelectorAll("figure[data-can-close] [aria-hidden='true'] > span")].map((s) => {
      const c = getComputedStyle(s);
      const same = (c.backgroundColor === canvas || c.backgroundColor === "rgba(0, 0, 0, 0)") && c.backgroundImage === "none" && c.boxShadow === "none";
      return { same, style: `${c.backgroundColor} ${c.backgroundImage} ${c.boxShadow} vs ${canvas}` };
    });
  });
  expect(fills.length, "completeness bar segments").toBeGreaterThan(0);
  for (const f of fills) expect(f.same, `segment indistinguishable from the page in forced colours: ${f.style}`).toBe(false);
});

// Step 12 quality gate (spec §10 "light + dark" on every screen): the axe sweep above runs in light only. This runs it
// again with dark chosen (the theme cookie the toggle writes) and with dark coming from the system preference alone,
// so contrast in the dark tokens is checked on every merchant page, not assumed (B44).
test("dark mode: 0 axe violations on every merchant page, chosen and from the system preference", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one sweep is enough");
  test.setTimeout(600_000);
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  const origin = new URL(page.url()).origin;
  await page.context().addCookies([{ name: "clearline_theme", value: "dark", url: origin }]);
  for (const path of MERCHANT_PAGES) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), `theme on ${path}`).toBe("dark");
    await expectNoAxeViolations(page, `${path} in dark (chosen)`);
  }
  await page.context().clearCookies({ name: "clearline_theme" });
  await page.emulateMedia({ colorScheme: "dark" });
  for (const path of MERCHANT_PAGES.slice(0, 3)) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), `system theme on ${path}`).toBe("dark");
    await expectNoAxeViolations(page, `${path} in dark (system preference)`);
  }
});

// Step 12 quality gate (spec §12 "screen-reader and 200%/400% zoom checks"). axe checks rules one element at a time;
// this checks the structure a screen-reader user navigates by, page by page: the language, a page title, one h1, the
// main landmark the skip link points at, headings that never skip a level going down, a name on every table and
// navigation, and no unlabelled image. The 200% zoom sweep is the 400% one at 640 px.
test("screen reader structure on every merchant page, and reflow at 200% zoom (640 px)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one sweep is enough");
  test.setTimeout(600_000);
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  const problems: string[] = [];
  for (const path of MERCHANT_PAGES) {
    await page.goto(path);
    await settled(page);
    const found = await page.evaluate(() => {
      const out: string[] = [];
      const shown = (e: Element) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === "fixed";
      const hidden = (e: Element) => !!e.closest('[aria-hidden="true"], [hidden]');
      const named = (e: Element) => !!(e.getAttribute("aria-label")?.trim() || e.getAttribute("aria-labelledby") || (e.tagName === "TABLE" && (e as HTMLTableElement).caption?.textContent?.trim()));
      if (!document.documentElement.lang) out.push("no lang on <html>");
      if (!document.title.trim()) out.push("empty <title>");
      const h1s = [...document.querySelectorAll("h1")].filter(shown);
      if (h1s.length !== 1) out.push(`${h1s.length} visible h1`);
      const mains = document.querySelectorAll('main, [role="main"]');
      if (mains.length !== 1) out.push(`${mains.length} main landmarks`);
      const skip = document.querySelector<HTMLAnchorElement>('a[href^="#"]');
      if (!skip || !/skip/i.test(skip.textContent ?? "")) out.push("first in-page link is not a skip link");
      else if (!document.getElementById(skip.getAttribute("href")!.slice(1))) out.push(`skip link target ${skip.getAttribute("href")} missing`);
      let last = 0;
      for (const h of [...(mains[0] ?? document.body).querySelectorAll("h1, h2, h3, h4, h5, h6")].filter((e) => shown(e) && !hidden(e))) {
        const level = Number(h.tagName[1]);
        if (last && level > last + 1) out.push(`heading skips h${last} → h${level}: "${h.textContent?.trim().slice(0, 60)}"`);
        last = level;
      }
      for (const t of document.querySelectorAll("table")) if (shown(t) && !hidden(t) && !named(t) && !named(t.closest('[role="region"]') ?? t)) out.push(`unnamed table: ${t.outerHTML.slice(0, 80)}`);
      const navs = [...document.querySelectorAll('nav, [role="navigation"]')].filter((n) => !hidden(n));
      if (navs.length > 1) for (const n of navs) if (!named(n)) out.push("more than one navigation, one has no name");
      for (const img of document.querySelectorAll("img")) if (!hidden(img) && img.getAttribute("alt") === null) out.push(`img without alt: ${img.getAttribute("src")}`);
      for (const svg of document.querySelectorAll("svg")) if (!hidden(svg) && !named(svg) && svg.getAttribute("role") !== "presentation" && !svg.querySelector("title")) out.push(`svg not hidden and not named: ${svg.outerHTML.slice(0, 80)}`);
      return out;
    });
    problems.push(...found.map((p) => `${path}: ${p}`));
  }
  expect(problems, problems.join("\n")).toEqual([]);
  await page.setViewportSize({ width: 640, height: 512 });
  for (const path of MERCHANT_PAGES) {
    await page.goto(path);
    await expectNoOverflow(page, `${path} at 640px (200% zoom)`);
  }
});
