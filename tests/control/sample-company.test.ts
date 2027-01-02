/**
 * v1/email-access part B: the SAMPLE COMPANY against PostgreSQL 16. A platform operator creates it from the console and
 * the build fills it, step by step, with the committed fictional pack through the app's normal services. Proves:
 *   - the world: the demo's 30-day outcomes (runs, the three documented cases' numbers, write-offs, approvals, owned
 *     exceptions, exports, two trade cases with exactly the planted findings), and determinism (a reset builds the same
 *     content, table by table);
 *   - isolation both ways for every table the sample company fills (row-level security on the runtime login);
 *   - no daily Merkle root for a sample company (worker and trigger), unsigned packs and statements, no payment proof;
 *   - live exports never include sample rows; the live organisation list stays live-only;
 *   - create, step and reset are platform-operator only (anyone else, and the runtime login: refused; console off: 404);
 *   - the fictional people cannot sign in (no accounts row; the sign-in refuses .invalid addresses);
 *   - a reset moves the real people's memberships with the same roles and retires the old company (nothing deleted);
 *   - the sample chain source is never served to a live organisation.
 * Fictional organisations and people only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { closeJobs, closeOwner, jobsDb, ownerDb, PASSWORD, resetBlank, signInWithMfa } from "./harness";
import { contentFingerprint } from "./sample-fingerprint";
import { seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { seedSgLive } from "./live-data";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase, withProvisioning } from "../../src/server/db/provisioning";
import { createUser } from "../../src/server/admin";
import { grantPlatformOperator } from "../../src/server/onboarding/operator";
import { platformOrgs } from "../../src/server/onboarding/platform";
import { resolveTenant, withTenant, type Principal, type TenantContext } from "../../src/server/tenant";
import { walletsView } from "../../src/server/wallets";
import { batchBridge, decideWriteoff, proposeWriteoff } from "../../src/server/merchant";
import { entityMatchRecords, evidencePack, merchantShell } from "../../src/server/merchant-ui";
import { monthEndPack, monthEndSignedPack } from "../../src/server/exports";
import { paymentProof } from "../../src/server/integrity/disclosure";
import { signedEvidencePack } from "../../src/server/integrity/evidence";
import { readStoreZip } from "../../src/lib/clearline/exports/zip";
import { ensureDailyRoot, sealPendingRoots } from "../../src/server/integrity/roots";
import { listTradeCases, tradeCaseDetail } from "../../src/server/trade";
import { sampleChainClientFor, SampleChainRefused } from "../../src/server/sample-company/chain";
import { createSampleCompany, resetSampleCompany, sampleCompanies, stepSampleCompany } from "../../src/server/sample-company/platform";
import { invitePerson, inviteTargets } from "../../src/server/onboarding/batch";
import { SAMPLE_COMPANY_LABEL } from "../../src/lib/clearline/sample/labels";
import { SAMPLE_UNITS_TOTAL } from "../../src/lib/clearline/sample/units";
import { SAMPLE_NOT_SIGNED } from "../../src/server/integrity/sample";
import { POST as authPOST } from "../../src/app/api/auth/[...all]/route";
import { POST as createPOST } from "../../src/app/api/control/platform/sample-company/route";
import { POST as stepPOST } from "../../src/app/api/control/platform/sample-company/step/route";
import { POST as resetPOST } from "../../src/app/api/control/platform/sample-company/reset/route";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
// a superuser of the throwaway test server (CI sets it in .github/workflows/ci.yml); without it some tests here cannot run
if (!process.env.CLEARLINE_TEST_SUPER_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_SUPER_URL (a superuser of the test server)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
const ORIGIN = process.env.CLEARLINE_ORIGIN!;

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const num = async (q: ReturnType<typeof sql>) => Number((await rows(q))[0].n);
async function refused(p: Promise<unknown>, re: RegExp, what?: string) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error; status?: number; code?: string }; expect(`${err.status ?? ""} ${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`, what).toMatch(new RegExp(re.source, "i")); return e; }
  throw new Error(`expected a refusal ${re}${what ? ` (${what})` : ""}`);
}

let s: LiveSeed;
let live: { fin: TenantContext; ops: TenantContext; entityId: string };
let operator: Principal, outsider: Principal;
let first = "", second = "";
const timings: { unit: string; ms: number }[] = [];
const stepMs: number[] = [];
let buildMs = 0;

async function build(orgId: string) {
  const t0 = Date.now();
  for (let i = 0; i < 400; i++) {
    const s0 = Date.now();
    const r = await stepSampleCompany(operator, { orgId });
    stepMs.push(Date.now() - s0);
    timings.push(...r.timings);
    if (r.finished) return Date.now() - t0;
  }
  throw new Error("sample company build did not finish");
}

/** The UTC day the live data was seeded: a run that crosses midnight UTC still finds that day pending (it failed at 00:00:56 UTC, 2 Jan 2027). */
let seededDay = "";
beforeAll(async () => {
  seededDay = new Date().toISOString().slice(0, 10);
  useTestStorage(true);
  delete process.env.CLEARLINE_TRADE_FINANCE; // the trade screens are on for a sample company even with the flag off
  process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
  await resetBlank();
  const db = ownerDb();
  s = await seedLiveMerchants(db, "-smpl");
  const sg = await seedSgLive(s, "ZQX-LIVE-ONLY");
  live = { fin: sg.fin, ops: sg.ops, entityId: sg.entityId };
  const op = await createUser(db, { email: "operator@platform-smpl.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@platform-smpl.example");
  operator = { userId: op, name: "Operator (fictional)", email: "operator@platform-smpl.example" };
  const out = await createUser(db, { email: "outsider@platform-smpl.example", name: "Outsider (fictional)", password: PASSWORD });
  outsider = { userId: out, name: "Outsider (fictional)", email: "outsider@platform-smpl.example" };
  first = (await createSampleCompany(operator)).orgId;
  buildMs = await build(first);
}, 600_000);
afterAll(async () => {
  const byKind = new Map<string, number[]>();
  for (const x of timings) { const k = x.unit.split(" ")[0]; byKind.set(k, [...(byKind.get(k) ?? []), x.ms]); }
  const line = `[sample-company] first build ${buildMs} ms (both builds: ${stepMs.length} steps, max step ${Math.max(...stepMs)} ms); per unit kind (n, mean, max ms): ${JSON.stringify(Object.fromEntries([...byKind].map(([k, v]) => [k, [v.length, Math.round(v.reduce((a, b) => a + b, 0) / v.length), Math.max(...v)]])))}`;
  if (process.env.CLEARLINE_SAMPLE_TIMINGS_FILE) writeFileSync(process.env.CLEARLINE_SAMPLE_TIMINGS_FILE, `${line}\n${JSON.stringify(timings)}\n`);
  delete process.env.CLEARLINE_PLATFORM_CONSOLE;
  await closeProvisioningDatabase(); await closeDatabase(); await closeJobs(); await closeOwner();
});

const ctxOf = async (orgId: string, role: string) => {
  const [u] = await rows(sql`select u.id, u.name, u.email from organization_memberships m join users u on u.id = m.user_id where m.org_id = ${orgId} and m.role = ${role} and m.revoked_at is null and u.email like '%@sample-company.invalid'`);
  const [o] = await rows(sql`select slug from organizations where id = ${orgId}`);
  return resolveTenant({ userId: String(u.id), name: String(u.name), email: String(u.email) }, String(o.slug));
};

describe("the sample company's world", () => {
  it("is a fictional, provider-less merchant in data mode 'sample_company', labelled on every read model", async () => {
    const [o] = await rows(sql`select kind, data_mode, fictional, provider_org_id, name, slug from organizations where id = ${first}`);
    expect(o).toMatchObject({ kind: "merchant", data_mode: "sample_company", fictional: true, provider_org_id: null, name: "Kestrelbay Pte. Ltd. (fictional)" });
    expect(String(o.slug)).toMatch(/^sample-fictional-[a-z0-9]{8}$/);
    const shell = await merchantShell(await ctxOf(first, "finance"));
    expect(shell.label).toBe(SAMPLE_COMPANY_LABEL);
    expect((await merchantShell(live.fin)).label).not.toBe(SAMPLE_COMPANY_LABEL);
  });

  it("holds the 60-day outcomes on four chains: 120 runs, 205 invoices, 24 write-offs prepared (10 approved, 14 waiting), every exception owned", async () => {
    expect(await num(sql`select count(*) n from reconciliation_runs where org_id = ${first}`)).toBe(120);
    expect(await num(sql`select count(*) n from match_records where org_id = ${first}`)).toBe(195); // every invoice but the 10 nobody has paid yet
    expect(await num(sql`select count(*) n from invoices where org_id = ${first}`)).toBe(205);
    expect(await num(sql`select count(*) n from approval_requests where org_id = ${first} and status = 'pending'`)).toBe(14);
    expect(await num(sql`select count(*) n from approval_requests where org_id = ${first} and status = 'approved'`)).toBe(10);
    expect(await num(sql`select count(*) n from recon_exceptions where org_id = ${first} and status = 'open' and (owner_user_id is null or reason = '' or next_step = '')`)).toBe(0);
    expect(await num(sql`select count(*) n from recon_exceptions where org_id = ${first} and status = 'open'`)).toBeGreaterThan(0);
    // exceptions open and close on the sample calendar (the run's day), not at the minute the company was built
    const [ages] = await rows(sql`select min(opened_at) < '2026-11-05' as early, max(opened_at) > '2026-12-10' as late, bool_and(opened_at >= '2026-10-22' and opened_at < '2026-12-23') as inside,
      bool_and(closed_at is null or closed_at >= opened_at) as ordered, count(distinct opened_at::date)::int as days from recon_exceptions where org_id = ${first}`);
    expect(ages).toMatchObject({ early: true, late: true, inside: true, ordered: true });
    expect(Number(ages.days)).toBeGreaterThan(10);
    expect(await num(sql`select count(*) n from bank_lines where org_id = ${first} and source <> 'seed_fictional'`)).toBe(0);
    expect(await num(sql`select count(*) n from merchant_policy where org_id = ${first} and allow_imported_bank_lines_as_verified`)).toBe(0);
    const fin = await ctxOf(first, "finance");
    // every chain of the demo gives matched payments, and each kind of exception is there for a reason the engine gave
    const chains = await rows(sql`select t.network, count(distinct m.order_id)::int n from match_records m, jsonb_array_elements(m.chain->'transfers') x, chain_transfers t
      where m.org_id = ${first} and m.decision in ('matched', 'matched_with_difference') and t.org_id = m.org_id and t.tx_hash = x->>'txHash' group by 1 order by 1`);
    expect(chains.map((c) => c.network)).toEqual(["base", "ethereum", "solana", "tron"]);
    for (const c of chains) expect(Number(c.n), String(c.network)).toBeGreaterThan(10);
    const rules = (await rows(sql`select distinct rule_id from match_records where org_id = ${first} and decision = 'exception'`)).map((x) => String(x.rule_id));
    for (const r of ["M3.batch.held_by_provider", "M4.tolerance.underpayment_beyond_band", "M4.tolerance.overpayment_beyond_band", "M1.identity.lookalike_token"]) expect(rules, r).toContain(r);
    // both entities hold their own USD rates, so Transactions can show a USD line for each payment
    expect((await rows(sql`select distinct entity_id from fx_rates where org_id = ${first} and pair = 'USDC/USD' order by 1`)).map((x) => x.entity_id)).toEqual(["KB-SG", "KB-SG-USD"]);
    // the screens agree with the engine: Base needs 6,000 confirmations here
    expect((await walletsView(fin, Date.now())).depths.find((d) => d.network === "base")).toMatchObject({ enabled: true, floor: "6,000 blocks" });
    const [b1] = await rows(sql`select batch_id from settlement_batches where org_id = ${first} order by batch_id limit 1`);
    expect((await batchBridge(fin, String(b1.batch_id))).tied).toBe(true);
    // the chain evidence says what it is: the sample chain source, never "chain-verified"
    expect(await num(sql`select count(*) n from chain_reads where org_id = ${first} and host = 'Sample chain data (fictional)'`)).toBeGreaterThan(0);
    expect(await num(sql`select count(*) n from chain_reads where org_id = ${first} and host <> 'Sample chain data (fictional)'`)).toBe(0);
  });

  it("has each entity's month-end and evidence packs exported (audited), and two trade cases: the planted one with exactly its three findings", async () => {
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'merchant_month_end_pack_exported'`)).toBe(2);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'merchant_evidence_pack_exported'`)).toBe(4);
    const fin = await ctxOf(first, "finance");
    const cases = await listTradeCases(fin);
    expect(cases.map((c) => c.reference).sort()).toEqual(["WW-2026-0471", "WW-2026-0471-C"]);
    const planted = await tradeCaseDetail(fin, cases.find((c) => c.reference === "WW-2026-0471")!.id);
    expect(planted.findings.map((f) => f.code).sort()).toEqual(["INVOICE_OVER_TOLERANCE", "LATE_SHIPMENT", "PORT_OF_DISCHARGE_MISMATCH"]);
    const clean = await tradeCaseDetail(fin, cases.find((c) => c.reference === "WW-2026-0471-C")!.id);
    expect(clean.findings).toEqual([]);
  });

  it("has fictional people with no accounts row, who cannot sign in", async () => {
    const people = await rows(sql`select u.id, u.email from organization_memberships m join users u on u.id = m.user_id where m.org_id = ${first} and u.email like '%@sample-company.invalid'`);
    expect(people.length).toBe(4);
    expect(await num(sql`select count(*) n from accounts where user_id in (select u.id from users u where u.email like '%@sample-company.invalid')`)).toBe(0);
    for (const p of people) {
      const res = await authPOST(new Request(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email: p.email, password: PASSWORD }) }));
      expect(res.status, String(p.email)).toBeGreaterThanOrEqual(400);
    }
    // the operator is its Admin
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${first} and user_id = ${operator.userId} and role = 'admin' and revoked_at is null`)).toBe(1);
  });
});

describe("isolation, both ways, for every table the sample company fills", () => {
  it("a live member sees none of its rows, a sample member none of a live organisation's, and each sees its own", async () => {
    const tables = (await rows(sql`select table_name from information_schema.columns c where table_schema = 'public' and column_name = 'org_id'
      and exists (select 1 from information_schema.tables x where x.table_schema = 'public' and x.table_name = c.table_name and x.table_type = 'BASE TABLE') order by 1`)).map((r) => String(r.table_name));
    const filled: string[] = [];
    for (const tb of tables) if (await num(sql.raw(`select count(*) n from "${tb}" where org_id = '${first}'`))) filled.push(tb);
    // the build fills the merchant's whole world
    for (const tb of ["merchant_entities", "merchant_policy", "bank_accounts", "invoices", "provider_payment_records", "settlement_batches", "bank_lines", "match_records", "recon_exceptions", "reconciliation_runs", "chain_reads",
      "writeoff_proposals", "approval_requests", "approval_decisions", "audit_events", "trade_cases", "trade_documents", "trade_findings", "sample_companies", "organization_memberships"]) {
      expect(filled, tb).toContain(tb);
    }
    const sampleFin = await ctxOf(first, "finance");
    const countAs = async (userId: string, orgId: string, tb: string, where = "true") => {
      try { return Number((await withTenant({ userId, orgId }, (tx) => tx.execute(sql.raw(`select count(*) n from "${tb}" where ${where}`)), { read: true })).rows[0].n); } catch (e) {
        const msg = `${(e as Error).message} ${(e as Error & { cause?: Error }).cause?.message ?? ""}`;
        if (/permission denied/.test(msg)) return -1; // the runtime login cannot read this table at all
        throw e;
      }
    };
    const seen: Record<string, number> = {};
    for (const tb of filled) {
      // a live organisation's member, pointing at the sample company: none of its rows (a person may always read their
      // own membership rows, which belong to their own organisations)
      expect(Math.max(0, await countAs(live.fin.userId, first, tb, `org_id = '${first}'`)), `live member → sample ${tb}`).toBe(0);
      // the sample company's member, pointing at the live organisation: nothing
      expect(Math.max(0, await countAs(sampleFin.userId, s.orgs.a, tb, `org_id = '${s.orgs.a}'`)), `sample member → live ${tb}`).toBe(0);
      // in their own organisations: never the other's rows
      expect(Math.max(0, await countAs(sampleFin.userId, first, tb, `org_id <> '${first}'`)), `sample member's own view of ${tb}`).toBe(0);
      expect(Math.max(0, await countAs(live.fin.userId, s.orgs.a, tb, `org_id = '${first}'`)), `live member's own view of ${tb}`).toBe(0);
      seen[tb] = await countAs(sampleFin.userId, first, tb, `org_id = '${first}'`);
    }
    for (const tb of ["invoices", "match_records", "recon_exceptions", "trade_cases", "sample_companies"]) expect(seen[tb], tb).toBeGreaterThan(0);
  });

  it("sample_companies: members read their own row only; nobody on the runtime login writes it", async () => {
    const sampleFin = await ctxOf(first, "finance");
    expect((await withTenant({ userId: sampleFin.userId, orgId: first }, (tx) => tx.execute(sql`select org_id from sample_companies`), { read: true })).rows.map((r) => r.org_id)).toEqual([first]);
    expect((await withTenant({ userId: live.fin.userId, orgId: s.orgs.a }, (tx) => tx.execute(sql`select org_id from sample_companies`), { read: true })).rows).toEqual([]);
    await refused(withTenant({ userId: sampleFin.userId, orgId: first }, (tx) => tx.execute(sql`update sample_companies set units_done = 0`)), /permission denied/);
    await refused(withTenant({ userId: sampleFin.userId, orgId: first }, (tx) => tx.execute(sql`delete from sample_companies`)), /permission denied/);
  });
});

describe("integrity: never mixed into live roots, never signed", () => {
  it("the worker seals live days only; a daily root for a sample company is refused whoever writes it", async () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(await num(sql`select count(*) n from merkle_days_pending(${seededDay}::date, ${today}::date) where org_id = ${first}`)).toBe(0);
    expect(await num(sql`select count(*) n from merkle_days_pending_live(${seededDay}::date, ${today}::date) where org_id = ${first}`)).toBe(0);
    // one day, or two when the seeding itself crossed midnight UTC
    const liveDays = await num(sql`select count(*) n from merkle_days_pending_live(${seededDay}::date, ${today}::date) where org_id = ${s.orgs.a}`);
    expect(liveDays).toBeGreaterThanOrEqual(1);
    expect(liveDays).toBeLessThanOrEqual(2);
    const r = await sealPendingRoots(jobsDb(), new Date(Date.now() + 86_400_000));
    expect(r.sealed).toBeGreaterThan(0);
    expect(await num(sql`select count(*) n from daily_merkle_roots where org_id = ${s.orgs.a}`)).toBeGreaterThan(0);
    expect(await num(sql`select count(*) n from daily_merkle_roots where org_id = ${first}`)).toBe(0);
    await refused(ensureDailyRoot(jobsDb(), first, today, "on_demand"), /no daily Merkle root/);
    expect(await num(sql`select count(*) n from daily_merkle_roots where org_id = ${first}`)).toBe(0);
  });

  it("packs and approval statements stay unsigned with the key configured; no shareable payment proof", async () => {
    const saved = process.env.CLEARLINE_PACK_SIGNING_KEY;
    process.env.CLEARLINE_PACK_SIGNING_KEY = String(generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" })); // generated for this test only
    try {
      const fin = await ctxOf(first, "finance");
      const me = await monthEndSignedPack(fin, "KB-SG", "2026-11");
      expect(me.signed).toBe(false);
      expect(me.fileName).toMatch(/^clearline-month-end-sample-fictional-[a-z0-9]+-KB-SG-2026-11-unsigned\.zip$/);
      const sig = JSON.parse(new TextDecoder().decode(readStoreZip(me.body).get("signature.json")!));
      expect(sig.signature).toEqual({ status: "UNSIGNED", reason: expect.stringContaining(SAMPLE_NOT_SIGNED) });
      const integ = JSON.parse(new TextDecoder().decode(readStoreZip(me.body).get("integrity.json")!));
      expect([integ.roots.length, integ.records.length]).toEqual([0, 0]);
      const ev = await signedEvidencePack(fin, { kind: "month", entityId: "KB-SG", month: "2026-11" });
      expect([ev.signed, /-unsigned\.zip$/.test(ev.fileName)]).toEqual([false, true]);
      // the live organisation's pack IS signed with the same key (nothing changed for live)
      const lv = await monthEndSignedPack(live.fin, live.entityId, "2026-11");
      expect([lv.signed, /-signed\.zip$/.test(lv.fileName)]).toEqual([true, true]);
      expect(await num(sql`select count(*) n from approval_statements where org_id = ${first}`)).toBeGreaterThan(0);
      expect(await num(sql`select count(*) n from approval_statements where org_id = ${first} and signature is not null`)).toBe(0);
      const [pay] = await rows(sql`select order_id from match_records where org_id = ${first} order by order_id limit 1`);
      await refused(paymentProof(fin, String(pay.order_id)), /SAMPLE_COMPANY/);
    } finally { if (saved === undefined) delete process.env.CLEARLINE_PACK_SIGNING_KEY; else process.env.CLEARLINE_PACK_SIGNING_KEY = saved; }
  });
});

describe("live organisations never see the sample company", () => {
  it("a live month-end pack holds no sample rows; the sample's own exports say what they are", async () => {
    const lv = await monthEndPack(live.fin, live.entityId, "2026-11");
    const text = Buffer.from(lv.body).toString("latin1");
    for (const needle of ["-SAMPLE-", "Kestrelbay", "(fictional sample)", "sample-fictional-", "WW-2026-0471"]) expect(text.includes(needle), needle).toBe(false);
    const fin = await ctxOf(first, "finance");
    const sp = await monthEndPack(fin, "KB-SG", "2026-11");
    expect(sp.fileName).toMatch(/sample-fictional-/);
    expect((sp.manifest as { label: string }).label).toBe(SAMPLE_COMPANY_LABEL);
    const csv = await evidencePack(fin, { kind: "month", entityId: "KB-SG", month: "2026-11" }, "csv");
    expect(csv.fileName).toMatch(/^clearline-evidence-sample-fictional-/);
    expect(Buffer.from(csv.body).toString("utf8")).toContain(SAMPLE_COMPANY_LABEL);
  });

  it("the platform's live organisation list leaves sample companies out; the sample section lists them", async () => {
    const orgs = await platformOrgs(operator);
    expect(orgs.some((o) => o.id === first)).toBe(false);
    expect(orgs.some((o) => o.id === s.orgs.a)).toBe(true);
    expect((await sampleCompanies(operator)).map((x) => x.orgId)).toContain(first);
  });

  it("the sample chain source is refused for a live organisation, and a live run never uses it", async () => {
    await refused(sampleChainClientFor(live.fin, new Date()), /not found/i);
    await expect(sampleChainClientFor(live.fin, new Date())).rejects.toBeInstanceOf(SampleChainRefused);
    expect(await sampleChainClientFor(await ctxOf(first, "finance"), new Date())).toBeTruthy();
    expect(await num(sql`select count(*) n from chain_reads where org_id <> ${first} and host = 'Sample chain data (fictional)'`)).toBe(0);
  });
});

describe("create, step and reset: platform operators only", () => {
  it("refuses anyone else (404), the console switched off (404), and the runtime login (no grant)", async () => {
    for (const f of [() => createSampleCompany(outsider), () => stepSampleCompany(outsider, { orgId: first }), () => resetSampleCompany(outsider, { orgId: first }), () => sampleCompanies(outsider)]) await refused(f(), /404/);
    // a sample company's own Admin who is not an operator is refused too
    delete process.env.CLEARLINE_PLATFORM_CONSOLE;
    try {
      for (const f of [() => createSampleCompany(operator), () => stepSampleCompany(operator, { orgId: first }), () => resetSampleCompany(operator, { orgId: first }), () => sampleCompanies(operator)]) await refused(f(), /404/);
      const res = await createPOST(new Request(`${ORIGIN}/api/control/platform/sample-company`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: "{}" }));
      expect(res.status).toBeGreaterThanOrEqual(400);
    } finally { process.env.CLEARLINE_PLATFORM_CONSOLE = "1"; }
    await refused(withTenant({ userId: operator.userId, orgId: first }, (tx) => tx.execute(sql`select prov_sample_create('abcd1234', 'x', 'UTC', '{}'::jsonb, '[]'::jsonb, 1, null)`)), /permission denied/);
    await refused(withTenant({ userId: operator.userId, orgId: first }, (tx) => tx.execute(sql`select * from prov_sample_progress(${first}::uuid, 0)`)), /permission denied/);
    // the provisioning login re-checks the operator itself
    await refused(withProvisioning({ userId: outsider.userId }, (tx) => tx.call("prov_sample_companies", [])), /operator/i);
    await refused(withProvisioning({ userId: outsider.userId }, (tx) => tx.call("prov_sample_lease", [first, 30])), /operator/i);
    // only one current sample company: a second create is refused (a reset replaces it)
    await refused(createSampleCompany(operator), /reset it instead/);
  });

  it("the routes: same-origin and a signed-in operator only", async () => {
    const outsiderCookie = await signInWithMfa("outsider@platform-smpl.example");
    const post = (h: (r: Request) => Promise<Response>, url: string, cookie: string, body: unknown) =>
      h(new Request(`${ORIGIN}${url}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, cookie }, body: JSON.stringify(body) }));
    expect((await post(createPOST, "/api/control/platform/sample-company", outsiderCookie, {})).status).toBe(404);
    expect((await post(stepPOST, "/api/control/platform/sample-company/step", outsiderCookie, { orgId: first })).status).toBe(404);
    expect((await post(resetPOST, "/api/control/platform/sample-company/reset", outsiderCookie, { orgId: first })).status).toBe(404);
    expect((await post(stepPOST, "/api/control/platform/sample-company/step", "", { orgId: first })).status).toBeGreaterThanOrEqual(400);
    const operatorCookie = await signInWithMfa("operator@platform-smpl.example");
    const r = await post(stepPOST, "/api/control/platform/sample-company/step", operatorCookie, { orgId: first });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ orgId: first, finished: true, unitsDone: SAMPLE_UNITS_TOTAL });
  });
});

describe("an entity's match records before the planner has statistics for the organisation (fix/ci-control-db)", () => {
  // The reset's second build exported month-end packs for a company whose rows were newer than the tables' statistics.
  // The old join then took a nested loop over every invoice for every record (34 s here, statement timeout 15 s).
  // This recreates that state exactly: analyse the tables, then copy the sample company into a new organisation inside
  // one uncommitted transaction (rows the statistics cannot know), and read its records as a member, under row-level
  // security and the app's 15 s statement timeout. Everything is rolled back.
  it("reads them with the same rows as the join, well inside the statement timeout", async () => {
    const pool = new Pool({ connectionString: process.env.CLEARLINE_TEST_SUPER_URL, max: 1 });
    const c = await pool.connect();
    const copy = (table: string, extra: string) =>
      c.query(`insert into ${table} select (jsonb_populate_record(null::${table}, to_jsonb(r) || ${extra})).* from ${table} r where r.${table === "organizations" ? "id" : "org_id"} = $1`, [first]);
    try {
      await c.query("analyze invoices; analyze match_records");
      await c.query("begin");
      const fresh = String((await c.query("select gen_random_uuid() as id")).rows[0].id);
      await c.query("set local session_replication_role = replica");
      await copy("organizations", `jsonb_build_object('id', '${fresh}'::text, 'slug', r.slug || '-stats')`);
      for (const table of ["merchant_entities", "invoices", "match_records"]) await copy(table, `jsonb_build_object('org_id', '${fresh}'::text)`);
      await c.query("insert into organization_memberships (org_id, user_id, role) values ($1, $2, 'admin')", [fresh, operator.userId]);
      const expected = Number((await c.query("select count(*) n from match_records m join invoices i using (org_id, order_id) where m.org_id = $1 and i.entity_id = 'KB-SG'", [fresh])).rows[0].n);
      expect(expected).toBe(122); // B107: the demo world now carries two double-paid invoices, so KB-SG holds 122
      await c.query("set local session_replication_role = origin");
      await c.query("set local role clearline_runtime");
      await c.query("select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)", [operator.userId, fresh]);
      await c.query("set local statement_timeout = '15s'");
      const started = Date.now();
      const got = await entityMatchRecords(drizzle(c) as never, fresh, "KB-SG");
      const ms = Date.now() - started;
      expect(got.length).toBe(expected);
      expect(got.every(({ m, inv }) => m.orderId === inv.orderId && inv.entityId === "KB-SG")).toBe(true);
      expect(ms).toBeLessThan(5_000);
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release(); await pool.end();
    }
  }, 120_000);
});

describe("reset", () => {
  it("builds a fresh company with the same content, moves the real people's memberships with their roles, and retires the old one", async () => {
    // a real person in the sample company (as an invitation would add them), entity-scoped to KB-SG
    const db = ownerDb();
    const guestId = await createUser(db, { email: "guest@sample-visit.example", name: "Guest (fictional)", password: PASSWORD });
    await db.execute(sql`insert into organization_memberships (org_id, user_id, role, entity_scoped) values (${first}, ${guestId}, 'viewer', true)`);
    await db.execute(sql`insert into membership_entity_scopes (org_id, user_id, entity_id, granted_by) values (${first}, ${guestId}, 'KB-SG', ${operator.userId})`);
    // refused while the first is being reset already, and for a company that is not a sample company
    await refused(resetSampleCompany(operator, { orgId: s.orgs.a }), /only a current sample company can be replaced/);
    // v1/email-access (Parts B + C, drizzle/0099): a person invited to the sample company who has not accepted yet
    await invitePerson(operator, { email: "late-guest@sample-visit.example", organisations: [{ orgId: first, role: "viewer" }] });
    expect((await inviteTargets(operator)).map((t) => t.id)).toContain(first);
    const before = await num(sql`select count(*) n from audit_events where org_id = ${first}`);
    const r = await resetSampleCompany(operator, { orgId: first });
    second = r.orgId;
    await refused(resetSampleCompany(operator, { orgId: first }), /already being prepared/);
    // while the new one is being prepared, the people stay where they are; the new one says it is not ready
    const mid = await stepSampleCompany(operator, { orgId: second }, { budgetMs: 1 });
    expect(mid.finished).toBe(false);
    expect((await sampleCompanies(operator)).find((x) => x.orgId === second)).toMatchObject({ finishedAt: null, retiredAt: null });
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${first} and user_id = ${guestId} and revoked_at is null`)).toBe(1);
    await build(second);
    // moved, same roles and scopes; the old memberships ended; the old company retired; nothing deleted
    const moved = await rows(sql`select user_id, role, entity_scoped from organization_memberships where org_id = ${second} and revoked_at is null and user_id in (${guestId}, ${operator.userId}) order by role`);
    expect(moved.map((m) => [m.user_id, m.role, m.entity_scoped])).toEqual([[operator.userId, "admin", false], [guestId, "viewer", true]]);
    expect((await rows(sql`select entity_id from membership_entity_scopes where org_id = ${second} and user_id = ${guestId}`)).map((x) => x.entity_id)).toEqual(["KB-SG"]);
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${first} and revoked_at is null and user_id in (${guestId}, ${operator.userId})`)).toBe(0);
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${first} and revoked_at is null`)).toBe(4); // the fictional people stay with their company
    const [old] = await rows(sql`select retired_at, retired_by, replaced_by from sample_companies where org_id = ${first}`);
    expect(old.retired_at).not.toBeNull();
    expect([old.retired_by, old.replaced_by]).toEqual([operator.userId, second]);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first}`)).toBe(before + 2); // retired + the pending invitation revoked
    // the retired company: its pending invitation is revoked, it leaves the invite list, and no new invitation reaches it
    expect(await rows(sql`select status from org_invitations where org_id = ${first} and email = 'late-guest@sample-visit.example'`)).toEqual([{ status: "revoked" }]);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'invitation_revoked' and details->>'reason' = 'sample_company_reset'`)).toBe(1);
    const targets = (await inviteTargets(operator)).map((t) => t.id);
    expect(targets).not.toContain(first);
    expect(targets).toContain(second);
    await expect(invitePerson(operator, { email: "late-guest@sample-visit.example", organisations: [{ orgId: first, role: "viewer" }] })).rejects.toThrow(/reset|no such|not valid/i);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'sample_company_retired'`)).toBe(1);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${second} and action = 'sample_company_members_moved'`)).toBe(1);
    expect(await num(sql`select count(*) n from match_records where org_id = ${first}`)).toBe(195); // nothing deleted
    // the guest lands in the new company; the retired one is no longer theirs
    const ctx = await resolveTenant({ userId: guestId, name: "Guest (fictional)", email: "guest@sample-visit.example" }, undefined);
    expect(ctx.orgId).toBe(second);
    await expect(stepSampleCompany(operator, { orgId: first })).rejects.toThrow(/retired/);
  }, 600_000);

  it("is deterministic: the new company holds the same content as the first, table by table", async () => {
    const [a, b] = await Promise.all([first, second].map(async (o) => contentFingerprint(o, String((await rows(sql`select code from sample_companies where org_id = ${o}`))[0].code))));
    // tables that name the people or the company's own events differ by design (ids, codes, the reset's own audit)
    // (and the invitations: the reset test invites a person to the first company, which the reset then revokes)
    for (const tb of ["organization_memberships", "membership_entity_scopes", "sample_companies", "org_invitations"]) { delete a[tb]; delete b[tb]; }
    expect(b).toEqual(a);
  });

  it("an approval decided with the signing key configured gets an unsigned statement (the database refuses a signature)", async () => {
    const saved = process.env.CLEARLINE_PACK_SIGNING_KEY;
    process.env.CLEARLINE_PACK_SIGNING_KEY = String(generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" })); // generated for this test only
    try {
      const fin = await ctxOf(second, "finance"), appr = await ctxOf(second, "approver");
      const [wo] = await rows(sql`select id from writeoff_proposals where org_id = ${second} and status = 'proposed' order by id limit 1`);
      const before = await num(sql`select count(*) n from approval_statements where org_id = ${second}`);
      const req = await proposeWriteoff(fin, String(wo.id), "sample-test-wo-sign");
      await decideWriteoff(appr, req.body.requestId, { decision: "approve", reason: "Fictional test approval", payloadSha256: req.body.payloadSha256 }, "sample-test-wo-sign-ok");
      expect(await num(sql`select count(*) n from approval_statements where org_id = ${second}`)).toBe(before + 1);
      expect(await num(sql`select count(*) n from approval_statements where org_id = ${second} and signature is not null`)).toBe(0);
      // whoever writes it (the owner here): a signature on a sample company's statement is refused before anything else
      await refused(ownerDb().execute(sql`insert into approval_statements (org_id, decision_id, request_id, statement, statement_sha256, signature, sig_alg, key_id)
        select org_id, decision_id, request_id, statement, statement_sha256, 'x', 'ed25519-v1', 'k' from approval_statements where org_id = ${second} limit 1`), /never signed/);
    } finally { if (saved === undefined) delete process.env.CLEARLINE_PACK_SIGNING_KEY; else process.env.CLEARLINE_PACK_SIGNING_KEY = saved; }
  });
});
