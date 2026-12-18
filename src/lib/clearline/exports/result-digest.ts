/**
 * v3 Step 9 (master prompt §3 WOW 5: "re-running the manifest reproduces identical results and hash"). The month-end
 * pack's result digest: one SHA-256 over the files that are derived only from the month's inputs and decisions
 * (certificate, payments, journals, bridges, exceptions, ledger comparison, provenance). Files that change on every
 * export by design are left out and named with the reason: the evidence pack's audit trail grows with each export,
 * and the integrity proofs carry their generation time. So the same inputs and decisions give the same digest on every
 * re-run, and any change to a result changes it. Pure.
 */
import { createHash } from "node:crypto";

export const RESULT_DIGEST_ALG = "clearline-result-digest-v1";

/** Files whose bytes change on every export by design, with why; everything else in the pack counts. */
export const NOT_IN_RESULT_DIGEST: Readonly<Record<string, string>> = {
  "manifest.json": "lists every file and carries the export time",
  "evidence-pack.json": "its audit trail includes every earlier export of this pack",
  "integrity.json": "inclusion proofs carry their generation time",
  "signature.json": "signs manifest.json, which carries the export time",
};

export interface ResultDigest { alg: string; sha256: string; files: { name: string; sha256: string }[]; excluded: { name: string; why: string }[] }

const hex = (b: Uint8Array | string) => createHash("sha256").update(typeof b === "string" ? Buffer.from(b, "utf8") : b).digest("hex");

export function resultDigest(files: readonly { name: string; data: Uint8Array | string }[]): ResultDigest {
  const seen = new Set<string>();
  const counted: { name: string; sha256: string }[] = [];
  const excluded: { name: string; why: string }[] = [];
  for (const f of files) {
    if (seen.has(f.name)) throw new Error(`duplicate file in pack: ${f.name}`);
    seen.add(f.name);
    const why = NOT_IN_RESULT_DIGEST[f.name];
    if (why) excluded.push({ name: f.name, why });
    else counted.push({ name: f.name, sha256: hex(f.data) });
  }
  // order-independent: sorted by name (code-point order, not locale), one "name<TAB>sha256" line each
  const cmp = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  counted.sort(cmp);
  excluded.sort(cmp);
  const sha256 = hex(`${RESULT_DIGEST_ALG}\n${counted.map((c) => `${c.name}\t${c.sha256}`).join("\n")}\n`);
  return { alg: RESULT_DIGEST_ALG, sha256, files: counted, excluded };
}
