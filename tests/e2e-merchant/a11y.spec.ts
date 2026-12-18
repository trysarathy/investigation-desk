import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, signIn, signOut } from "./helpers";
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
