/**
 * v4 brief, architecture 1 ("Offchain sources: stubbed adapters with typed interfaces + a CSV importer"):
 * custodians (Fireblocks/BitGo-style) and exchanges. Payment-processor exports and bank statements already come in
 * through the upload pipeline and pickup sources; this file adds the other two kinds (B238).
 *
 * - `OffchainAdapter` is the one interface a real custodian or exchange connector implements. None is connected in
 *   this build: `notConnectedAdapter` is the stub every kind gets, and it reads nothing (no network, no keys).
 * - `parseOffchainCsv` reads a custodian's or exchange's transaction-history file into `OffchainTransfer` rows.
 *   It is header-driven, with a short list of plain column names: it does NOT claim to know any vendor's exact export
 *   format (none was checked against vendor docs), so a file that does not use these names is refused with the list.
 *
 * Read-only by construction: a custodian's record says what moved through an account the customer already holds;
 * Clearline never asks for an API key that can sign, and never moves funds. Amounts are exact base units (bigint
 * strings) from the token's decimals, which the caller passes from the issuer-contract list; never a float.
 */
import { parseCsv } from "@/lib/csv/parse";
import { isIsoInstant } from "../tx";
import type { ChainNetwork } from "../merchant/chain/model";

export type OffchainKind = "custodian" | "exchange";
export const OFFCHAIN_KIND_LABEL: Record<OffchainKind, string> = { custodian: "Custodian", exchange: "Exchange" };

export interface OffchainTransfer {
  kind: OffchainKind;
  /** The source's own name for itself, as the customer typed it ("Fireblocks vault 3"). */
  source: string;
  /** The source's id for this movement; with `source` it is the idempotency key (no log index exists off chain). */
  externalId: string;
  /** The account, vault or sub-account at the source. */
  account: string;
  direction: "in" | "out";
  symbol: string;
  decimals: number;
  /** Exact base units, never negative: the direction says which way. */
  amountBaseUnits: string;
  /** Null when the movement stayed inside the source (an internal transfer has no chain transaction). */
  network: ChainNetwork | null;
  txHash: string | null;
  counterparty: string | null;
  occurredAt: string;
  /** The file's own line, kept so every number traces back to what the source said. */
  raw: Record<string, string>;
}

/** The same movement read twice (a file uploaded again) has the same key, so it is stored once. */
export const offchainKey = (t: Pick<OffchainTransfer, "kind" | "source" | "externalId">) => `${t.kind}|${t.source}|${t.externalId}`;

export interface OffchainStatus { connected: false; words: string }

export interface OffchainAdapter {
  readonly kind: OffchainKind;
  readonly name: string;
  status(): OffchainStatus;
  /** Movements since a cursor; a stub refuses, so nothing is ever invented. */
  fetchSince(cursor: string | null): Promise<{ transfers: OffchainTransfer[]; cursor: string | null }>;
}

export class OffchainNotConnected extends Error { constructor(readonly kind: OffchainKind, message: string) { super(message); } }

export function notConnectedAdapter(kind: OffchainKind, name: string): OffchainAdapter {
  const words = `${OFFCHAIN_KIND_LABEL[kind]} connection is not built yet. Upload its transaction history as a CSV instead.`;
  return {
    kind, name,
    status: () => ({ connected: false, words }),
    fetchSince: async () => { throw new OffchainNotConnected(kind, words); },
  };
}

/** Accepted header names for each field (compared without case, spaces, dashes or underscores). */
const COLUMNS = {
  externalId: ["id", "transaction id", "txid", "reference"],
  account: ["account", "vault", "wallet", "sub account"],
  direction: ["direction", "type"],
  symbol: ["asset", "token", "currency"],
  amount: ["amount", "quantity"],
  network: ["network", "chain", "blockchain"],
  txHash: ["tx hash", "transaction hash", "hash"],
  counterparty: ["counterparty", "address", "counterparty address"],
  occurredAt: ["time", "date", "timestamp", "created at"],
} as const;
type Field = keyof typeof COLUMNS;
const REQUIRED: Field[] = ["externalId", "account", "direction", "symbol", "amount", "occurredAt"];
const squash = (h: string) => h.toLowerCase().replace(/[\s_-]+/g, "");

const DIRECTION: Record<string, "in" | "out"> = { in: "in", incoming: "in", deposit: "in", received: "in", out: "out", outgoing: "out", withdrawal: "out", sent: "out" };
const NETWORK: Record<string, ChainNetwork> = {
  ethereum: "ethereum", eth: "ethereum", base: "base", arbitrum: "arbitrum_one", arbitrumone: "arbitrum_one",
  polygon: "polygon", tron: "tron", trx: "tron", solana: "solana", sol: "solana",
};

/** "1,250.5" is refused (a thousands comma is ambiguous); "1250.5" with 6 decimals → "1250500000". */
function baseUnits(v: string, decimals: number): string | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(v);
  if (!m || (m[2] ?? "").length > decimals) return null;
  return BigInt(m[1] + (m[2] ?? "").padEnd(decimals, "0")).toString();
}

export interface OffchainCsvResult { transfers: OffchainTransfer[]; errors: string[] }

/**
 * Reads one source's CSV. `decimals` maps a token symbol to its decimals, from the issuer-contract list: a symbol
 * not on it is refused rather than guessed. Whole-file problems (a missing column) refuse every row; a bad row is
 * named by its line and left out, and the rest are read.
 */
export function parseOffchainCsv(text: string, i: { kind: OffchainKind; source: string; decimals: ReadonlyMap<string, number> }): OffchainCsvResult {
  const p = parseCsv(text);
  if (p.fileErrors.length) return { transfers: [], errors: p.fileErrors };
  const at: Partial<Record<Field, number>> = {};
  const heads = p.header.map(squash);
  for (const f of Object.keys(COLUMNS) as Field[]) {
    const idx = heads.findIndex((h) => (COLUMNS[f] as readonly string[]).some((n) => squash(n) === h));
    if (idx >= 0) at[f] = idx;
  }
  const missing = REQUIRED.filter((f) => at[f] === undefined);
  if (missing.length) return { transfers: [], errors: missing.map((f) => `No ${f} column. Use one of: ${COLUMNS[f].join(", ")}.`) };

  const errors = p.recordErrors.map((e) => `Line ${e.line}: ${e.message}`), seen = new Set<string>(), transfers: OffchainTransfer[] = [];
  for (const r of p.records) {
    const cell = (f: Field) => (at[f] === undefined ? "" : (r.cells[at[f]!] ?? "").trim());
    const bad = (why: string) => errors.push(`Line ${r.line}: ${why}`);
    const externalId = cell("externalId"), account = cell("account"), symbol = cell("symbol").toUpperCase(), occurredAt = cell("occurredAt");
    if (!externalId) { bad("no id."); continue; }
    if (!account) { bad("no account."); continue; }
    const direction = DIRECTION[cell("direction").toLowerCase()];
    if (!direction) { bad(`direction "${cell("direction")}" is not in or out.`); continue; }
    const decimals = i.decimals.get(symbol);
    if (decimals === undefined) { bad(`token "${symbol}" is not on the token list.`); continue; }
    const amountBaseUnits = baseUnits(cell("amount"), decimals);
    if (amountBaseUnits === null || amountBaseUnits === "0") { bad(`amount "${cell("amount")}" is not a plain positive number with at most ${decimals} decimals.`); continue; }
    if (!isIsoInstant(occurredAt)) { bad(`time "${occurredAt}" needs a date, time and zone (2026-11-03T09:15:00Z).`); continue; }
    const net = cell("network"), network = net ? NETWORK[squash(net)] : null;
    if (net && !network) { bad(`network "${net}" is not one Clearline reads.`); continue; }
    const t: OffchainTransfer = {
      kind: i.kind, source: i.source, externalId, account, direction, symbol, decimals, amountBaseUnits,
      network: network ?? null, txHash: cell("txHash") || null, counterparty: cell("counterparty") || null, occurredAt,
      raw: Object.fromEntries(p.header.map((h, k) => [h, r.cells[k] ?? ""])),
    };
    const key = offchainKey(t);
    if (seen.has(key)) { bad(`id "${externalId}" appears twice in the file; the first is kept.`); continue; }
    seen.add(key);
    transfers.push(t);
  }
  return { transfers, errors };
}
