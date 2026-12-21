/**
 * v4 M4 (0118): the same USDC-on-Base payment in a sample company and in an ordinary workspace, on Postgres. The sample
 * company matches it; the other neither matches it nor sees Base or Solana tokens. Test mode · illustrative data.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant } from "../../src/server/tenant";
import { createOrganization, createUser, grantMembership } from "../../src/server/admin";
import { sampleChainClientFor } from "../../src/server/sample-company/chain";
import { loadReconcileInput, writeIngested } from "../../src/server/merchant-store";
import { reconcile, type ReconcileInput } from "../../src/lib/clearline/merchant";
import { USDC_BASE } from "../../src/lib/clearline/merchant/chain/networks";
import { case1 } from "../../src/lib/clearline/merchant/fixtures/case1";

const ENT = "ENT-BASE-01";
/** Case 1 with every token leg moved to USDC on Base, at a chosen depth. */
function onBase(confirmations: number): ReconcileInput {
  const src = case1();
  const move = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(move);
    if (!v || typeof v !== "object") return v;
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "network" ? "base" : k === "contract" || k === "tokenContract" ? USDC_BASE : k === "claimedSymbol" ? "USDC" : k === "confirmations" ? confirmations : k === "entityId" ? ENT : move(x)]));
    return o;
  };
  const moved = move({ ...src, networks: undefined, tokens: undefined }) as ReconcileInput;
  return { ...moved, networks: src.networks, tokens: [...src.tokens, { network: "base", contract: USDC_BASE, symbol: "USDC", decimals: 6 }], entity: { ...src.entity, id: ENT } };
}

const org = { sample: "", live: "" };
let user = "";
type K = keyof typeof org;
const as = <T>(k: K, fn: Parameters<typeof withTenant<T>>[1]) => withTenant({ userId: user, orgId: org[k] }, fn, { read: true });
const decisions = async (k: K) => {
  const input = await as(k, (tx) => loadReconcileInput(tx, org[k], ENT));
  return { input, r: reconcile(input) };
};

beforeAll(async () => {
  await resetAndSeed();
  const db = ownerDb(), email = "ops@base-check.example";
  user = await createUser(db, { email, name: "Base check (fictional)", password: PASSWORD });
  for (const k of ["sample", "live"] as const) {
    org[k] = await createOrganization(db, { slug: `base-check-${k}`, name: `Base check ${k} (fictional)`, seed: "empty" });
    await db.execute(sql`update organizations set kind = 'merchant', data_mode = ${k === "sample" ? "sample_company" : "live"} where id = ${org[k]}`);
    await grantMembership(db, { orgSlug: `base-check-${k}`, email, role: "payment_ops" });
    const i = onBase(6_000);
    await db.transaction(async (tx) => {
      await tx.insert(t.merchantEntities).values({ orgId: org[k], id: ENT, name: i.entity.name, functionalCurrency: i.entity.functionalCurrency, ledger: "xero", timezone: i.entity.timeZone.name, utcOffsetMinutes: i.entity.timeZone.utcOffsetMinutes });
      await tx.insert(t.merchantPolicy).values({ orgId: org[k], entityId: ENT, toleranceBps: i.policy.tolerancePct, toleranceAbsMinor: i.policy.toleranceAbsMinor, toleranceCombine: i.policy.toleranceCombine,
        writeoffThresholdMinor: i.policy.writeoffThresholdMinor, approverRoles: [...i.policy.approverRoles], senderFeeBoundBaseUnits: i.policy.senderFeeBoundBaseUnits.toString() });
      const { invoices, quotes, paymentLinks, providerRecords, transfers, batches, batchLines, bankLines, fxRates, addressFacts } = i;
      await writeIngested(tx, org[k], ENT, { invoices, quotes, paymentLinks, providerRecords, transfers, batches, batchLines, bankLines, fxRates, addressFacts }, { chainSource: "recorded_fixture", bankSource: "seed_fictional", finalised: () => true });
    });
  }
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

it("only a sample company sees the Base and Solana tokens", async () => {
  const nets = (k: K) => as(k, async (tx) => [...new Set((await tx.select().from(t.tokenConfig)).map((x) => x.network))].sort());
  expect(await nets("sample")).toEqual(["base", "ethereum", "solana", "tron"]);
  expect(await nets("live")).toEqual(["ethereum", "tron"]);
});

it("naming a sample company in the query does not open its tokens to another workspace", async () => {
  const input = await as("live", (tx) => loadReconcileInput(tx, org.live, ENT));
  expect(input.tokens.map((x) => x.network).sort()).toEqual(["ethereum", "ethereum", "tron"]);
  await expect(as("live", (tx) => loadReconcileInput(tx, org.sample, ENT))).rejects.toThrow();
});

it("the sample company matches the Base payments exactly as the original case matches", async () => {
  const { input, r } = await decisions("sample");
  expect(input.networks.filter((n) => n.enabled).map((n) => `${n.network} ${n.confirmationsRequired}`).sort()).toEqual(["base 6000", "ethereum 12", "solana 32", "tron 19"]);
  const want = Object.fromEntries(reconcile(case1()).records.map((m) => [m.orderId, m.explanation.decision]));
  expect(Object.fromEntries(r.records.map((m) => [m.orderId, m.explanation.decision]))).toEqual(want);
  expect(Object.values(want)).toContain("matched_with_difference");
});

it("an ordinary workspace matches none of them", async () => {
  const { input, r } = await decisions("live");
  expect(input.networks.filter((n) => n.enabled).map((n) => n.network).sort()).toEqual(["ethereum", "tron"]);
  expect(r.records.filter((m) => m.explanation.decision === "matched" || m.explanation.decision === "matched_with_difference")).toEqual([]);
});

it("a sample company made from an earlier sample is not read against today's recording", async () => {
  const ctx = { userId: user, orgId: org.sample };
  await expect(sampleChainClientFor(ctx)).rejects.toMatchObject({ code: "SAMPLE_OUT_OF_DATE" });
  await ownerDb().execute(sql`insert into merchant_entities (org_id, id, name, functional_currency, ledger, timezone) values (${org.sample}, 'KB-SG', 'Kestrelbay (fictional)', 'SGD', 'xero', 'Asia/Singapore')`);
  expect(await sampleChainClientFor(ctx)).toBeTruthy();
});

it("the owner's login, which row-level security does not bind, reads the same tokens as the app", async () => {
  for (const k of ["sample", "live"] as const) {
    const owner = await ownerDb().transaction((tx) => loadReconcileInput(tx, org[k], ENT));
    expect(owner.tokens, k).toEqual((await as(k, (tx) => loadReconcileInput(tx, org[k], ENT))).tokens);
  }
});
