/**
 * The content of a sample company, table by table, without ids, times or its code (shared by sample-company.test.ts,
 * the reset's determinism, and sample-company-driver.test.ts, a unit re-run after a crash).
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { ownerDb } from "./harness";

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TS = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:\d{2})?)?/g;
const SEALED_COLUMNS = /"[a-z_]+_(?:enc|bidx)":(?:"[^"]*"|null),?/g;
// random by design: a stored file's storage key, and a cross-check's input digest (over its documents' ids)
const RANDOM_COLUMNS = /"(?:storage_key|input_sha256)":"[^"]*",?/g;
/** Content of every org-scoped table for one organisation, without ids, times or its code (as tests/control/demo.test.ts). */
export async function contentFingerprint(org: string, code: string): Promise<Record<string, string>> {
  const tables = (await rows(sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'org_id' order by 1`)).map((r) => String(r.table_name));
  const out: Record<string, string> = {};
  for (const tb of tables) {
    // the actor and the key, digests over ids and times, per-organisation keys: not content (as the demo's own test)
    if (["audit_events", "idempotency_records", "approval_statements", "daily_merkle_roots", "record_disclosures", "audit_chain_legacy", "audit_chain_erasures", "org_data_keys"].includes(tb)) continue;
    const rs = (await rows(sql.raw(`select row_to_json(x)::text as j from "${tb}" x where org_id = '${org}'`))).map((r) => String(r.j)
      .replace(SEALED_COLUMNS, "").replace(RANDOM_COLUMNS, "").replace(UUID, "U").replace(TS, "T").split(code).join("CODE"));
    rs.sort();
    out[tb] = `${rs.length}:${createHash("sha256").update(rs.join("\n")).digest("hex").slice(0, 16)}`;
  }
  return out;
}

