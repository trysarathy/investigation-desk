import { defineConfig, devices } from "@playwright/test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testDeployEnv } from "./tests/deploy-env";

/**
 * The file-based payments screens (/payments and /payments/[id]) with the clear line (Step 7, B17), in a browser.
 * They are not reachable on the customer preview (CLEARLINE_CUSTOMER_PREVIEW=1 allow-lists /clearline only), so this
 * starts its own server on a scratch data directory (DESK_DATA_DIR) with chain lookups off (LIVE_LOOKUPS=off: no
 * network; every lookup is "unknown", so links wait instead of guessing). Runs in the clearline-browser CI job after
 * the customer-journey suite, on the same `next build`.
 */
const preinstalled = [
  process.env.CLEARLINE_PW_CHROMIUM,
  "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",
  "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
].find((p) => p && existsSync(p));
const launchOptions = preinstalled ? { executablePath: preinstalled } : {};
const dataDir = process.env.PAYMENTS_E2E_DATA_DIR || mkdtempSync(join(tmpdir(), "payments-e2e-"));
process.env.PAYMENTS_E2E_DATA_DIR = dataDir; // the same directory in the config and in every worker

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "payments-rail.spec.ts",
  timeout: 90000,
  retries: 0,
  workers: 1, // the projects share one data directory
  use: { baseURL: "http://127.0.0.1:3186", trace: "retain-on-failure", screenshot: "only-on-failure", launchOptions },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { ...devices["iPhone 13"], browserName: "chromium", viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npx next start -H 127.0.0.1 -p 3186",
    url: "http://127.0.0.1:3186/payments",
    timeout: 120000,
    reuseExistingServer: false,
    env: { DESK_DATA_DIR: dataDir, LIVE_LOOKUPS: "off", NEXT_TELEMETRY_DISABLED: "1", CLEARLINE_DEPLOY_ENV: testDeployEnv() },
  },
  reporter: [["line"]],
});
