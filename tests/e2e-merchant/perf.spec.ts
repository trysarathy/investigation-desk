import { expect, test } from "@playwright/test";
import { settled, signIn, signOut } from "./helpers";
import { MERCHANT_PAGES, PROVIDER_PAGES, reconciledDemo } from "./setup";

/*
 * Load time on the local production build (`next start`) with the seeded, reconciled demo: for every page, five full
 * navigations; the median (from navigation start until the page is on screen with no loading state) must be under
 * one second. Results are attached to the test and printed.
 */
test("every merchant and provider page loads in under 1 s (median of 5)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "measured once, at desktop size");
  test.setTimeout(600_000);
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  const rows: { path: string; samples: number[]; median: number }[] = [];
  const measure = async (paths: readonly string[]) => { for (const path of paths) {
    await page.goto(path); // warm-up (first compile of the route's server bundle)
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = Date.now();
      await page.goto(path);
      await settled(page);
      samples.push(Date.now() - t0);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    rows.push({ path, samples, median: sorted[2] });
  } };
  await measure(MERCHANT_PAGES);
  await signOut(page);
  await signIn(page, "admin@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  await measure(PROVIDER_PAGES);
  const table = rows.map((r) => `${String(r.median).padStart(5)} ms  ${r.path}  [${r.samples.join(", ")}]`).join("\n");
  console.log(`merchant page load (median of 5):\n${table}`);
  await info.attach("load-times.json", { body: JSON.stringify(rows, null, 2), contentType: "application/json" });
  for (const r of rows) expect(r.median, r.path).toBeLessThan(1000);
});

/*
 * Master prompt v3 §12 performance budgets, each measured on the local production build with the seeded, reconciled
 * demo (small data set, one machine):
 *   - Close cockpit first render < 1.5 s (median of 5 full navigations; the browser's own navigation timing: the later
 *     of the load event's end and the first contentful paint, read once the page is on screen with no loading state)
 *   - evidence view < 300 ms (the payment page with its clear line, and the exception page; same measure)
 *   - interactions < 100 ms (an exception page's a / e / n keys: from the key's event time until the next frame after
 *     focus lands on the Owner, evidence or note control; median of 5 presses per key)
 * Time-to-first-result < 5 min on the replay set waits for F4 (a real-transfer replay set); the synthetic run's time is
 * in MATCHING_EVALS.md.
 */
const COCKPIT = "/control/merchant/month-end?entity=ENT-SG-02&month=2026-11";
const EVIDENCE_VIEWS = ["/control/merchant/payments/BK-24817", "/control/merchant/payments/BK-24871", "/control/merchant/exceptions/EX-BK-24830"] as const;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test("spec §12 budgets: Close cockpit < 1.5 s, evidence view < 300 ms, interactions < 100 ms", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "measured once, at desktop size");
  test.setTimeout(300_000);
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  const loads: { path: string; budget: number; samples: number[]; median: number }[] = [];
  for (const [path, budget] of [[COCKPIT, 1500], ...EVIDENCE_VIEWS.map((p) => [p, 300] as const)] as const) {
    await page.goto(path); // warm-up (first compile of the route's server bundle)
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      await page.goto(path);
      await settled(page);
      // the browser's own clock, from navigation start: the later of the load event's end and the first contentful
      // paint. (Timing from the test runner, as the 1 s test above does, adds about 270 ms of harness round trips.)
      samples.push(await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
        const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? Number.POSITIVE_INFINITY;
        return Math.round(Math.max(nav.loadEventEnd, fcp));
      }));
    }
    loads.push({ path, budget, samples, median: median(samples) });
  }

  const keys: { key: string; target: string; samples: number[]; median: number }[] = [];
  await page.goto(EVIDENCE_VIEWS[2]);
  await settled(page);
  // the keys work once the page is hydrated: press until the first one lands (not measured)
  await expect(async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("a");
    await expect(page.locator("#assign select")).toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  for (const [key, target] of [["a", "#assign select"], ["e", "#evidence textarea"], ["n", "#note textarea"]] as const) {
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
      // the listener is installed (and awaited) before the key is pressed, so the key's own event is the one timed
      await page.evaluate((sel) => {
        (window as unknown as { __latency: Promise<number> }).__latency = new Promise<number>((resolve, reject) => {
          let at = -1;
          const start = performance.now();
          window.addEventListener("keydown", (e) => { at = e.timeStamp; }, { capture: true, once: true });
          const check = () => {
            if (at >= 0 && document.activeElement === document.querySelector(sel)) requestAnimationFrame(() => resolve(performance.now() - at));
            else if (performance.now() - start > 5000) reject(new Error(`focus never reached ${sel}`));
            else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
      }, target);
      await page.keyboard.press(key);
      samples.push(Math.round(await page.evaluate(() => (window as unknown as { __latency: Promise<number> }).__latency)));
    }
    keys.push({ key, target, samples, median: median(samples) });
  }

  const table = [
    ...loads.map((r) => `${String(r.median).padStart(5)} ms  (budget ${r.budget})  ${r.path}  [${r.samples.join(", ")}]`),
    ...keys.map((k) => `${String(k.median).padStart(5)} ms  (budget 100)  key "${k.key}" → ${k.target}  [${k.samples.join(", ")}]`),
  ].join("\n");
  console.log(`§12 budgets (median of 5):\n${table}`);
  await info.attach("section12-budgets.json", { body: JSON.stringify({ loads, keys }, null, 2), contentType: "application/json" });
  for (const r of loads) expect(r.median, r.path).toBeLessThan(r.budget);
  for (const k of keys) expect(k.median, `key ${k.key}`).toBeLessThan(100);
});
