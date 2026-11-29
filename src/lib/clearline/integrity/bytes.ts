/**
 * Byte helpers for the integrity code (hash chain, Merkle tree, statements). Pure: no Node or browser APIs beyond
 * TextEncoder, so the same functions run on the server, in tests and in the offline verifier's port
 * (scripts/verify-pack.mjs mirrors them).
 */
import { sha256Bytes } from "../sha256";

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function fromHex(h: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(h)) throw new Error("not lowercase hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const sha256 = (b: Uint8Array): Uint8Array => sha256Bytes(b);
export const sha256HexOf = (b: Uint8Array | string): string => toHex(sha256(typeof b === "string" ? utf8(b) : b));

/**
 * One field of a canonical byte string: 0x00 for NULL, else 0x01 || uint32 big-endian byte length || UTF-8 bytes.
 * The same encoding as audit_chain_field() in drizzle/0092_audit_hash_chain.sql.
 */
export function field(x: string | null | undefined): Uint8Array {
  if (x === null || x === undefined) return new Uint8Array([0]);
  const b = utf8(x);
  const out = new Uint8Array(5 + b.length);
  out[0] = 1;
  new DataView(out.buffer).setUint32(1, b.length);
  out.set(b, 5);
  return out;
}

export function base64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Equal length and bytes. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
