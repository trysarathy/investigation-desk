/**
 * SWIFT MT942 interim transaction reports → normalised bank lines (ledger-grade). The same :61:/:86: reader as MT940
 * (mt940.ts); an MT942 carries no balances, so its entries are checked against its own :90D:/:90C: totals instead,
 * and a report that disagrees with them is refused whole. Lines read from an MT942 are told apart from the final MT940
 * by `sourceFormat`, never by their values: the same transaction in both files gives the same values, so the upload
 * duplicate check (src/server/uploads.ts) recognises it when the final statement arrives.
 */
import { parseSwift, type Mt940Options } from "./mt940";
import type { BankParseResult } from "./types";

export type Mt942Options = Mt940Options;

export function parseMt942(input: Uint8Array | string, opts: Mt942Options = {}): BankParseResult {
  return parseSwift(input, "mt942", opts);
}
