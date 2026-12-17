/**
 * v3 connector interface (docs/ARCHITECTURE.md §4, docs/DECISIONS.md B5): every source Clearline reads is a
 * SourceAdapter with three steps:
 *
 *   discover()        what this source can deliver (addresses, files, accounts). No records.
 *   fetch(period)     the raw sources for one period [from, to). Read-only. Nothing is read yet: each source's read()
 *                     runs inside normalise, so a failing source is reported there, never thrown past the adapter.
 *   normalise(srcs)   raw → canonical through the shared contract (common.ts collect): a failed source is reported,
 *                     a bad row is rejected with its row number, duplicates are handled, delivery order never matters.
 *
 * fetch() records the period on the adapter instance and normalise() applies it, so one instance reads one period at
 * a time. A thin layer over the existing adapters, not a rewrite: the parsers and their conformance test are unchanged.
 * Read-only by construction: no adapter holds, moves or sends money or tokens, and none holds a key.
 */
import type { BankLine, BankParseResult } from "../../ingest/bank/types";
import { NETWORKS, TOKENS } from "../config";
import type { NetworkConfig, TokenConfig } from "../types";
import { type ChainClient, type ChainTarget, type ReadTransfer, parseRecordedTransfer } from "./chain";
import { type AdapterResult, type AdapterSource, RowError, collect, emptyResult, jsonItems } from "./common";

export type SourceKind = "chain" | "provider_export" | "settlement" | "bank" | "fx";
export interface Period { from: string; to: string }
export interface Discovered { id: string; kind: SourceKind; label: string }

export interface SourceAdapter<Raw, Canonical> {
  readonly kind: SourceKind;
  discover(): Promise<Discovered[]>;
  /** Property syntax on purpose: the outbound-request scan forbids a bare global-fetch call shape in server code. */
  readonly fetch: (period: Period) => Promise<AdapterSource<Raw>[]>;
  normalise(sources: readonly AdapterSource<Raw>[]): Promise<AdapterResult<Canonical>>;
}

/** fetch then normalise: the whole read for one period. */
export async function readPeriod<R, C>(adapter: SourceAdapter<R, C>, period: Period): Promise<AdapterResult<C>> {
  assertPeriod(period);
  return adapter.normalise(await adapter.fetch(period));
}

export function assertPeriod(p: Period): void {
  const a = Date.parse(p.from), b = Date.parse(p.to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) throw new RangeError("period: from must be a valid instant before to");
}

/**
 * Chain: one source per deposit address. The chain client takes only `since`, so `to` is applied after the read: a
 * transfer at or after `to` belongs to a later period and is left out (not an error).
 */
export function chainAdapter(client: ChainClient, targets: readonly ChainTarget[], o: { tokens?: readonly TokenConfig[]; networks?: readonly NetworkConfig[] } = {}): SourceAdapter<unknown, ReadTransfer> {
  let window: Period | undefined;
  return {
    kind: "chain",
    discover: async () => targets.map((t) => ({ id: `${t.network}:${t.address}`, kind: "chain" as const, label: `${t.network} deposit address ${t.address}` })),
    fetch: async (period) => {
      assertPeriod(period);
      window = period;
      return targets.map((t) => ({ id: `${t.network}:${t.address}`, read: () => client.transfersTo(t.network, t.address, period.from) }));
    },
    normalise: async (sources) => {
      const opts = { since: window?.from ?? "1970-01-01T00:00:00.000Z", tokens: o.tokens ?? TOKENS, networks: o.networks ?? NETWORKS };
      const r = await collect(sources, (raw, id) => ({ items: jsonItems(raw, id) }), (i) => parseRecordedTransfer(i, opts), (t) => `${t.network}|${t.txHash}|${t.logIndex}`);
      if (!window) return r;
      const end = Date.parse(window.to);
      return { ...r, accepted: r.accepted.filter((t) => Date.parse(t.timestamp) < end) };
    },
  };
}

/** A named file the person uploaded (or a fixture). Files are already scoped to a period by whoever produced them. */
export interface NamedFile<Raw> { id: string; label: string; read: () => Raw | Promise<Raw> }

/**
 * Any file-based source whose existing reader takes AdapterSource[] (provider export, settlement report, FX). The
 * period is recorded, not applied: these files are period-scoped by the provider [ASSUMPTION, as today].
 */
export function fileAdapter<Raw, C>(kind: Exclude<SourceKind, "chain" | "bank">, files: readonly NamedFile<Raw>[], read: (sources: readonly AdapterSource[]) => Promise<AdapterResult<C>>): SourceAdapter<Raw, C> {
  return {
    kind,
    discover: async () => files.map((f) => ({ id: f.id, kind, label: f.label })),
    fetch: async (period) => { assertPeriod(period); return files.map((f) => ({ id: f.id, read: f.read })); },
    normalise: (sources) => read(sources as readonly AdapterSource[]),
  };
}

/**
 * Bank statements, now through the shared contract: each file is parsed by its format's parser (camt.053/054, MT940/
 * MT942, BAI2); a file the parser refuses is reported as unreadable and the other files continue; a line repeated
 * across two files with identical content is accepted once; lines are returned in line-id order. Lines whose value
 * date is outside the period are left out (not an error).
 */
export function bankAdapter(files: readonly NamedFile<Uint8Array | string>[], parse: (input: Uint8Array | string) => BankParseResult): SourceAdapter<Uint8Array | string, BankLine> {
  let window: Period | undefined;
  return {
    kind: "bank",
    discover: async () => files.map((f) => ({ id: f.id, kind: "bank" as const, label: f.label })),
    fetch: async (period) => { assertPeriod(period); window = period; return files.map((f) => ({ id: f.id, read: f.read })); },
    normalise: async (sources) => {
      if (!sources.length) return emptyResult<BankLine>();
      const r = await collect<BankLine>(
        sources,
        (raw, id) => {
          if (typeof raw !== "string" && !(raw instanceof Uint8Array)) throw new RowError("expected the statement file's bytes or text");
          const parsed = parse(raw);
          return { items: parsed.lines.map((value, i) => ({ source: id, row: i + 1, value })) };
        },
        (item) => item.value as BankLine,
        (l) => l.lineId,
      );
      if (!window) return r;
      const from = window.from.slice(0, 10), to = window.to.slice(0, 10);
      return { ...r, accepted: r.accepted.filter((l) => l.valueDate >= from && l.valueDate < to) };
    },
  };
}
