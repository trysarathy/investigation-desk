/**
 * v1/email-access part B: the sample company's data pack as JSON. Amounts are bigints in the engine's types; JSON has
 * none, so a bigint is written as its decimal digits followed by "n" ("12345n") and read back as a bigint. The pack
 * generator checks that every value survives the round trip (no plain string in the pack looks like one). Pure.
 */
export const PACK_VERSION = 1 as const;
const BIG = /^-?\d+n$/;

export function encodePack(v: unknown): string {
  const text = JSON.stringify(v, (_k, x) => {
    if (typeof x === "bigint") return `${x.toString()}n`;
    if (typeof x === "string" && BIG.test(x)) throw new Error(`sample pack: the string ${JSON.stringify(x)} would read back as a number`);
    return x;
  });
  return `${text}\n`;
}

export function decodePack<T = unknown>(text: string): T {
  return JSON.parse(text, (_k, x) => (typeof x === "string" && BIG.test(x) ? BigInt(x.slice(0, -1)) : x)) as T;
}
