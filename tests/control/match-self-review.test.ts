/**
 * Platform plan E1 (maker ≠ checker): the member who ran the reconciliation that produced a match result may not
 * review that result; another member may. Roles are shown with the brief's duties (Finance (preparer)). Fictional
 * seeded merchants. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { recordMatchReview, runReconciliation } from "../../src/server/merchant";
import { RequestRefused } from "../../src/server/errors";
import { listOrgUsers } from "../../src/server/org-admin";
import { roleLabelWithDuty } from "../../src/server/authz";

let n = 0;
const key = () => `self-review-${++n}-${Date.now()}`;
const users: Record<string, string> = {};
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
let ops: TenantContext, fin: TenantContext;

beforeAll(async () => {
  await resetAndSeed();
  Object.assign(users, (await seedMerchantCases(ownerDb(), { password: PASSWORD, case3: "after_part_1" })).users);
  ops = await ctx("ops@straits-demo.example");
  fin = await ctx("finance@straits-demo.example");
  expect((await runReconciliation(ops, "ENT-SG-01", key())).body).toMatchObject({ changed: true });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("E1: a member never reviews their own reconciliation result", () => {
  it("the member who ran the reconciliation is refused; another member reviews it", async () => {
    await expect(recordMatchReview(ops, "BK-24817", { verdict: "correct" }, key())).rejects.toSatisfy((e: unknown) => e instanceof RequestRefused && e.code === "SELF_REVIEW");
    expect(await recordMatchReview(fin, "BK-24817", { verdict: "correct" }, key())).toMatchObject({ orderId: "BK-24817", verdict: "correct" });
  });

  it("running the same input again makes that member a maker of the result too", async () => {
    expect((await runReconciliation(fin, "ENT-SG-01", key())).body).toMatchObject({ status: "no_change" });
    await expect(recordMatchReview(fin, "BK-24836", { verdict: "wrong" }, key())).rejects.toSatisfy((e: unknown) => e instanceof RequestRefused && e.code === "SELF_REVIEW");
    expect(await recordMatchReview(await ctx("approver@straits-demo.example"), "BK-24836", { verdict: "wrong" }, key())).toMatchObject({ verdict: "wrong" });
  });
});

describe("E1: roles shown with the brief's duties", () => {
  it("preparer = Payment Operations or Finance; Auditor is read-only; other names unchanged", async () => {
    expect(["payment_ops", "finance", "approver", "admin", "viewer", "auditor"].map((r) => roleLabelWithDuty(r as never)))
      .toEqual(["Payment Operations (preparer)", "Finance (preparer)", "Approver", "Admin", "Viewer", "Auditor (read-only)"]);
    const list = await listOrgUsers(await ctx("admin@straits-demo.example"));
    expect(list.find((u) => u.role === "finance")?.roleLabel).toBe("Finance (preparer)");
  });
});
