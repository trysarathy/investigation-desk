/**
 * v1 phase 1.1: a canonical snapshot of everything the runtime login (`clearline_runtime`, through `clearline_app`)
 * may do in the database: its role attributes and memberships, its effective privileges on the database, the public
 * schema, every non-partition relation and column, every sequence and every function, and the row-level-security
 * policies that name it (or PUBLIC). Only privileges it HAS are listed, so a new object it cannot touch adds nothing.
 *
 * The committed fixture (tests/control/fixtures/runtime-grants.json) was first captured from migrations 0000–0041 at
 * the base commit 6352925, before the provisioning role existed (B1 changed nothing in it). It was regenerated on the
 * integrated wave 1 stack (migrations to 0069), adding only what B2 (0050/0051), A2 (0044) and B3 (0053/0054) grant
 * on purpose (listed in the wave 1 integration commit), and again on the integrated wave 2 stack (migrations to 0085:
 * 377 -> 808 entries, 431 added, 0 removed; the categories are listed in the wave 2 integration commit and in
 * docs/release/DECISIONS_LOG_V1.md), and for 0087 (upload_blobs: SELECT, INSERT, DELETE and its five policies; 8 added, 0
 * removed), for 0094 (trade finance: SELECT, INSERT and five policies on each of the eight trade_* tables; 56 added,
 * 0 removed), and for 0091 (v1/ledger-grade part 3, evidence_consumptions: SELECT, INSERT, UPDATE of its three release
 * columns, its six policies, and EXECUTE on the SECURITY DEFINER evidence_held_elsewhere; 14 added, 0 removed), and for
 * 0092/0093 (the audit chain, daily roots, disclosure salts, approval statements: SELECT on 5 tables, INSERT on 3, their 25
 * isolation and Auditor policies, and 3 SECURITY DEFINER functions; 36 added, 0 removed), and for 0098 (v1/email-access
 * part B, sample_companies: SELECT, its isolation and four Auditor policies, and EXECUTE on is_sample_company; 7 added, 0 removed), and for 0100 (v1/self-serve, self_serve_orgs: SELECT, its isolation and four Auditor policies; 6 added, 0 removed), and for
 * 0102 (v1/self-serve part B: EXECUTE on the SECURITY DEFINER self_serve_touch and self_serve_my_workspace, and the four
 * Auditor policies on each of self_serve_activity_days and self_serve_erasures, which the runtime has no grant on; 10 added, 0 removed), and for 0108 (feat/retention-cron: EXECUTE on the SECURITY DEFINER
 * retention_runs_recent, Admins only, no table grant; 1 added, 0 removed), and for 0113 (v3 Step 9: EXECUTE on the SECURITY DEFINER
 * app_revoke_auditor_grant, unscoped Admins only, still no table write on auditor_grants; 1 added, 0 removed, and for 0114 (v3 Step 10,
 * entity_wallets: SELECT, its isolation, entity-scope and four Auditor policies, and its keep trigger function; 9 added, 0 removed), and for 0115 (v3 Step 9:
 * EXECUTE on the SECURITY DEFINER app_grant_auditor_months, unscoped Admins only, still no table write on auditor_grants; 1 added, 0 removed), and for 0116 (v4 M5, api_keys:
 * SELECT of every column but the key's hash, its Admin-only read and four Auditor policies, its keep trigger function, and EXECUTE on
 * the three SECURITY DEFINER app_*_api_key functions, unscoped Admins only; 0 removed), and for 0117 (EXECUTE on the SECURITY DEFINER
 * app_use_api_key, which answers only for a working key's exact hash; 1 added, 0 removed), and for 0118 (v4 M4: the read policy
 * of token_config, which hides sample-only tokens from every workspace but a sample company; 1 added, 0 removed), and for 0119
 * (v4 M5, webhooks: SELECT on three tables behind an Admin-only read and the four Auditor policies each, their keep trigger function,
 * and EXECUTE on six SECURITY DEFINER app_*_webhook* functions; no table write; 0 removed), and for 0120
 * (v4 M1, chain_streams and chain_events: SELECT and INSERT, UPDATE of the moving columns only, their seven policies each and two keep
 * trigger functions; 0 removed), and for 0121 (chain_stream_tries: SELECT, INSERT, UPDATE of its result columns, seven policies; 0 removed),
 * and for 0122 (v4 P1, public demo: RESTRICTIVE SELECT policies only, which hide real people and what they made from the demo visitor, and EXECUTE on
 * public_demo_may_see, which they call; no table grant; 0 removed), and for 0125 (v4 P3: the entity_scope policy of approval_requests also
 * covers the kind merchant_rate, by the entity in its payload; the same policy, reworded; no new grant), and for 0128 (v4 M6: the same
 * policy also covers ledger_reversal, by the entity in its payload; no new grant), and for 0133 (v4 M5 Logs tab: api_request_log SELECT, its
 * five policies, EXECUTE on app_log_api_request; no table write; 0 removed), and for 0137 (B134 confirmation depths: org_network_depth SELECT,
 * INSERT, UPDATE of four columns, its three isolation, four Auditor and one public demo policy, its trigger function; 15 added, 0 removed), and for 0147 (B239 custodian and exchange files:
 * offchain_transfers SELECT and INSERT, its two isolation, entity scope, four Auditor and one public demo policy, the self-serve write guard; 10 added, 0 removed);
 * tests/control/provisioning.test.ts compares it with the fully migrated database. Regenerate it ONLY when a reviewed migration intentionally changes the runtime grants:
 *   CLEARLINE_TEST_OWNER_URL=... npx tsx tests/control/runtime-grants.ts > tests/control/fixtures/runtime-grants.json
 */
import { Pool } from "pg";

type Query = (text: string) => Promise<{ rows: Record<string, unknown>[] }>;

const RUNTIME = "clearline_runtime";

export async function runtimeGrantSnapshot(q: Query, role = RUNTIME): Promise<string[]> {
  const lit = `'${role.replace(/'/g, "''")}'`;
  const out: string[] = [];
  const add = async (sqlText: string) => { for (const r of (await q(sqlText)).rows) out.push(String(r.g)); };
  await add(`select 'role ' || rolname || ' super=' || rolsuper || ' bypassrls=' || rolbypassrls || ' createrole=' || rolcreaterole
    || ' createdb=' || rolcreatedb || ' inherit=' || rolinherit || ' login=' || rolcanlogin as g from pg_roles where rolname = ${lit}`);
  await add(`select 'member-of ' || r.rolname as g from pg_roles r where r.rolname <> ${lit} and pg_has_role(${lit}, r.oid, 'MEMBER')`);
  await add(`select 'database ' || p as g from unnest(array['CONNECT','TEMPORARY','CREATE']) p where has_database_privilege(${lit}, current_database(), p)`);
  await add(`select 'schema public ' || p as g from unnest(array['USAGE','CREATE']) p where has_schema_privilege(${lit}, 'public', p)`);
  await add(`select 'table ' || c.relname || ' ' || p as g from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
    where n.nspname = 'public' and c.relkind in ('r','p','v','m','f') and not c.relispartition and has_table_privilege(${lit}, c.oid, p)`);
  await add(`select 'column ' || c.relname || '.' || a.attname || ' ' || p as g from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p
    where n.nspname = 'public' and c.relkind in ('r','p','v','m','f') and not c.relispartition
      and has_column_privilege(${lit}, c.oid, a.attnum, p) and not has_table_privilege(${lit}, c.oid, p)`);
  await add(`select 'sequence ' || c.relname || ' ' || p as g from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join unnest(array['USAGE','SELECT','UPDATE']) p
    where n.nspname = 'public' and c.relkind = 'S' and has_sequence_privilege(${lit}, c.oid, p)`);
  await add(`select 'function ' || p.oid::regprocedure::text || case when p.prosecdef then ' definer' else '' end as g
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege(${lit}, p.oid, 'EXECUTE')`);
  await add(`select 'policy ' || tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd || ' to=' || array_to_string(roles, ',')
      || ' using=' || coalesce(qual, '-') || ' check=' || coalesce(with_check, '-') as g
    from pg_policies where schemaname = 'public' and (roles && array['public', 'clearline_app', ${lit}]::name[])
      and tablename not in (select c.relname from pg_class c where c.relispartition)`);
  return [...new Set(out)].sort();
}

/** Prints the snapshot of the database at CLEARLINE_TEST_OWNER_URL (the fixture's generator). */
async function main() {
  const pool = new Pool({ connectionString: process.env.CLEARLINE_TEST_OWNER_URL });
  try { console.log(JSON.stringify(await runtimeGrantSnapshot((t) => pool.query(t)), null, 1)); } finally { await pool.end(); }
}
if (process.argv[1]?.endsWith("runtime-grants.ts")) void main();
