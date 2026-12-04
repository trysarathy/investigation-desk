import "server-only";
import { sql } from "drizzle-orm";
import { storeZip } from "@/lib/clearline/exports/zip";
import { HASH_ALG } from "@/lib/clearline/integrity/algorithms";
import { sha256HexOf, utf8 } from "@/lib/clearline/integrity/bytes";
import type { IntegrityRecord, PackIntegrity, PackSignatureFile } from "@/lib/clearline/integrity/verify";
import type { Db, Tx } from "../db/client";
import { ensureDailyRoot, type DayTree } from "./roots";
import { signBytes, signingKey } from "./signing";

/**
 * Signed packs (ledger-grade part 4): an evidence pack or a month-end pack as one ZIP with
 *   manifest.json   the pack's own manifest, listing every other file with its SHA-256 (sha256-v1), integrity.json too
 *   integrity.json  the signed daily root(s) and, for every record in the pack (each audit event, each imported file),
 *                   its leaf, an inclusion proof against that day's root and, for an audit event, the canonical
 *                   fields that give its chain hash
 *   signature.json  an Ed25519 signature over manifest.json's bytes with the Clearline key, or UNSIGNED
 * Anyone can check it on /verify or offline with scripts/verify-pack.mjs and the published public key.
 */

const TS = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

export interface PackRecords { auditSeqs: readonly number[]; uploadIds: readonly string[] }

export async function packIntegrity(conn: Db | Tx, orgId: string, recs: PackRecords, now = new Date()): Promise<PackIntegrity & { unchained: number }> {
  const seqs = [...new Set(recs.auditSeqs.map(Number))];
  const audit = seqs.length ? (await conn.execute(sql`
    select e.org_id::text as org_id, coalesce(e.chain_index, l.chain_index) as chain_index, e.seq, e.engine_id, e.source, e.actor_user_id, e.action,
      e.entity_type, e.entity_id, e.summary, to_char(e.at at time zone 'UTC', ${sql.raw(TS)}) as at_text,
      to_char(e.chained_at at time zone 'UTC', ${sql.raw(TS)}) as chained_text, e.details::text as details_text,
      coalesce(e.prev_hash, l.prev_hash) as prev_hash, coalesce(e.hash, l.hash) as hash, coalesce(e.hash_alg, l.hash_alg) as hash_alg,
      to_char(coalesce(e.chained_at, e.at) at time zone 'UTC', 'YYYY-MM-DD') as day
    from audit_events e left join audit_chain_legacy l on l.org_id = e.org_id and l.seq = e.seq
    where e.org_id = ${orgId}::uuid and e.seq = any(${`{${seqs.join(",")}}`}::bigint[]) order by 2`)).rows : [];
  const ids = [...new Set(recs.uploadIds)];
  const files = ids.length ? (await conn.execute(sql`select id::text as id, content_sha256, file_type, original_name, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day
    from uploads where org_id = ${orgId}::uuid and id = any(${`{${ids.join(",")}}`}::uuid[]) order by created_at, id`)).rows : [];

  const days = new Map<string, DayTree>();
  const dayTree = async (day: string) => { if (!days.has(day)) days.set(day, await ensureDailyRoot(conn, orgId, day, "on_demand", now)); return days.get(day)!; };
  const records: IntegrityRecord[] = [];
  let unchained = 0;
  const place = async (kind: string, ref: string, value: string, day: string, extra: Partial<IntegrityRecord>) => {
    const d = await dayTree(day);
    const i = d.tree.indexOf(kind, ref);
    if (i < 0 || d.tree.leaves[i].value !== value) { unchained++; return; }
    records.push({ kind, ref, value, day, leafIndex: i, treeSize: d.tree.size, proof: d.tree.proofHex(i), ...extra });
  };
  for (const r of audit) {
    if (!r.hash) { unchained++; continue; }
    await place("audit", String(r.chain_index), String(r.hash), String(r.day), {
      chain: { prevHash: String(r.prev_hash), hashAlg: String(r.hash_alg), event: {
        orgId: String(r.org_id), chainIndex: String(r.chain_index), seq: String(r.seq), engineId: (r.engine_id as string | null) ?? null, source: String(r.source),
        actorUserId: (r.actor_user_id as string | null) ?? null, action: String(r.action), entityType: (r.entity_type as string | null) ?? null, entityId: (r.entity_id as string | null) ?? null,
        summary: String(r.summary), at: String(r.at_text), chainedAt: (r.chained_text as string | null) ?? null, detailsText: (r.details_text as string | null) ?? null } },
    });
  }
  for (const f of files) await place("file", String(f.id), String(f.content_sha256), String(f.day), { file: { name: String(f.original_name), fileType: String(f.file_type) } });
  return {
    type: "clearline.pack-integrity", v: 1, organisation: orgId, generatedAt: now.toISOString(),
    roots: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ day: d.day, ...d.root })),
    records, unchained,
  };
}

export interface SealedPack { body: Uint8Array; sha256: string; signed: boolean; keyId: string | null; manifest: Record<string, unknown> }

/** The ZIP: manifest.json (with every file's SHA-256, integrity.json included), the files, integrity.json, signature.json. */
export function sealPack(files: { name: string; data: Uint8Array | string }[], manifestBase: Record<string, unknown>, integrity: PackIntegrity & { unchained?: number }, zipDate: string,
  opts: { unsignedReason?: string } = {}): SealedPack {
  const { unchained, ...integ } = integrity;
  const integrityJson = JSON.stringify(integ, null, 2) + "\n";
  const all = [...files, { name: "integrity.json", data: integrityJson }];
  // v1/email-access: a sample company's pack is never signed, whatever key is configured (opts.unsignedReason)
  const key = opts.unsignedReason ? null : signingKey();
  const manifest = {
    ...manifestBase,
    hashAlg: HASH_ALG,
    integrity: { file: "integrity.json", roots: integ.roots.length, records: integ.records.length, recordsWithoutProof: unchained ?? 0,
      signature: key ? { status: "signed", keyId: key.keyId, file: "signature.json" } : { status: "UNSIGNED", file: "signature.json", ...(opts.unsignedReason ? { reason: opts.unsignedReason } : {}) },
      verify: "Check on /verify, or offline: node scripts/verify-pack.mjs <pack.zip> --public-key <clearline-public-key.pem>" },
    files: all.map((f) => ({ name: f.name, sha256: sha256HexOf(typeof f.data === "string" ? utf8(f.data) : f.data), sha256Alg: HASH_ALG })),
  };
  const manifestJson = JSON.stringify(manifest, null, 2) + "\n";
  const sigFile: PackSignatureFile = { type: "clearline.pack-signature", v: 1, signedFile: "manifest.json", sha256: sha256HexOf(manifestJson), hashAlg: HASH_ALG, signature: opts.unsignedReason ? { status: "UNSIGNED", reason: opts.unsignedReason } : signBytes(utf8(manifestJson), key) };
  const body = storeZip([{ name: "manifest.json", data: manifestJson }, ...all, { name: "signature.json", data: JSON.stringify(sigFile, null, 2) + "\n" }], zipDate);
  return { body, sha256: sha256HexOf(body), signed: !!key, keyId: key?.keyId ?? null, manifest };
}
