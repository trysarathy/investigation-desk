import { expect, test } from "@playwright/test";

/**
 * v1/self-serve part A, switched OFF (this suite's server never sets CLEARLINE_SELF_SIGNUP): the sign-in page has no
 * "Create your account", the sign-up page is the not-found page, both endpoints are 404s, and the sign-up page's CSP is the usual one.
 */
test("self sign-up off: no link, no page, no endpoints", async ({ page, request }) => {
  await page.goto("/control/sign-in");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create your account" })).toHaveCount(0);
  await expect(page.getByTestId("create-account-link")).toHaveCount(0);
  // streamed under the root loading boundary, so the not-found page comes with HTTP 200 (as tests/e2e-control/access.spec.ts)
  const res = await page.goto("/control/sign-in/create-account");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not found");
  await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
  await expect(page.getByLabel("Company")).toHaveCount(0);
  expect(res?.headers()["content-security-policy"]).toContain("frame-src 'none'");
  for (const p of ["start", "verify"]) {
    const r = await request.post(`/api/auth/clearline/create-account/${p}`, { data: { method: "code", code: "000000" }, headers: { origin: new URL(page.url()).origin } });
    expect(r.status(), p).toBe(404);
  }
});
