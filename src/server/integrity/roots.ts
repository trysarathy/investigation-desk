import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { MerkleTree, type Leaf } from "@/lib/clearline/merkle";
import { utf8 } from "@/lib/clearline/integrity/bytes";
import { rootStatement, statementText, type Signature, type SignedStatement } from "@/lib/clearline/integrity/statements";
import type { Db, Tx } from "../db/client";
import * as t from "../db/schema";
import { signBytes, signingKey } from "./signing";

/**
 * Daily Merkle roots per organisation (ledger-grade part 4, drizzle/0093). The day's leaves come from ONE database
 * function, merkle_daily_leaves(org, day): audit events (their chain hashes), imported files (uploads: their content
 * SHA-256), disclosure commitments and trade document versions (trade_documents, once that table exists). A new kind
 * of record is added there, in one place.
 *
 * A root is a snapshot: asking for a day that is not over gives the root of the leaves so far; the worker seals
 * finished days (sealPendingRoots). Each stored root carries its canonical statement and an Ed25519 signature with
 * the Clearline key, or is UNSIGNED (key_id 'unsigned') when no key is configured.
 */

type Conn = Db | Tx;
export interface DayTree { orgId: string; day: string; tree: MerkleTree; root: SignedStatement; rootId: string }

export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** The day's leaves, in the database's order (ord_at, kind, ref). The caller's connection must be allowed (see 0093). */
export async function dailyLeaves(conn: Conn, orgId: string, day: string): Promise<Leaf[]> {
  const r = await conn.execute(sql`select kind, ref, value from merkle_daily_leaves(${orgId}::uuid, ${day}::date)`);
  return r.rows.map((x) => ({ kind: String(x.kind), ref: String(x.ref), value: String(x.value) }));
}

const sigOf = (row: { signature: string | null; sigAlg: string | null; keyId: string }): Signature =>
  row.signature ? { status: "signed", alg: row.sigAlg!, keyId: row.keyId, value: row.signature } : { status: "UNSIGNED", reason: "This root was computed while no Clearline signing key was configured." };

/**
 * The root of the day's current leaves, stored (and signed with the current key, when there is one) if no identical
 * root is stored yet. Returns the tree too, for inclusion proofs.
 */
export async function ensureDailyRoot(conn: Conn, orgId: string, day: string, by: "job" | "on_demand", now = new Date()): Promise<DayTree> {
  const tree = new MerkleTree(await dailyLeaves(conn, orgId, day));
  const root = tree.rootHex();
  const key = signingKey();
  const keyId = key?.keyId ?? "unsigned";
  const stored = async (statement: string, sig: Signature | null) => (await conn.execute(sql`select id, statement, signature, sig_alg, key_id from merkle_root_record(${orgId}::uuid, ${day}::date, ${root},
    ${tree.size}::integer, ${statement}, ${sig?.status === "signed" ? sig.value : null}, ${sig?.status === "signed" ? sig.alg : null}, ${keyId}, ${by}, ${now.toISOString()}::timestamptz)`)).rows[0];
  // stored once per (organisation, day, root, key): an identical root already stored is returned as it was signed
  const statement = statementText(rootStatement({ organisation: orgId, day, root, leafCount: tree.size, computedAt: now.toISOString() }));
  const r = await stored(statement, signBytes(utf8(statement), key));
  const row = { id: String(r.id), statement: String(r.statement), signature: (r.signature as string | null) ?? null, sigAlg: (r.sig_alg as string | null) ?? null, keyId: String(r.key_id) };
  return { orgId, day, tree, root: { statement: row.statement, signature: sigOf(row) }, rootId: row.id };
}

/** The latest stored roots of an organisation (newest day first), for the Evidence page. */
export async function recentRoots(conn: Conn, orgId: string, limit = 7) {
  return conn.select().from(t.dailyMerkleRoots).where(eq(t.dailyMerkleRoots.orgId, orgId)).orderBy(desc(t.dailyMerkleRoots.day), desc(t.dailyMerkleRoots.computedAt)).limit(limit);
}

/**
 * The worker's pass (jobs login): every (organisation, finished UTC day) of the last `days` days whose leaves no
 * stored root covers yet gets its root. Sample companies are left out (drizzle/0098 refuses a root for one). Today is left alone until it is over (an on-demand root covers it meanwhile).
 */
export async function sealPendingRoots(jobs: Conn, now: Date, days = 7): Promise<{ sealed: number; signed: boolean }> {
  const to = new Date(now.getTime() - 86_400_000), from = new Date(now.getTime() - days * 86_400_000);
  // v1/email-access (drizzle/0098): the list without sample companies (fictional data has no daily roots)
  const due = (await jobs.execute(sql`select org_id, day::text as day from merkle_days_pending_live(${utcDay(from)}::date, ${utcDay(to)}::date)`)).rows;
  for (const d of due) await ensureDailyRoot(jobs, String(d.org_id), String(d.day), "job", now);
  return { sealed: due.length, signed: !!signingKey() };
}
