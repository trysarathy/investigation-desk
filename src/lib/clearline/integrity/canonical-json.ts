/**
 * Canonical JSON for every statement Clearline signs or commits to (daily roots, pack signatures, disclosure records,
 * approval statements): object keys sorted by UTF-16 code unit (JavaScript's default sort), no whitespace, strings and
 * numbers as JSON.stringify writes them, arrays in order. `undefined` members are left out; non-finite numbers,
 * functions and other non-JSON values are refused. Amounts are always strings (minor units), never floats.
 */
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json | undefined };

export function canonicalJson(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("canonical JSON: non-finite number");
    return JSON.stringify(v);
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  throw new Error(`canonical JSON: unsupported value of type ${typeof v}`);
}
