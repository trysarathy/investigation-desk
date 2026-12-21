import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, ne } from "drizzle-orm";
import { NETWORKS, normAddress } from "@/lib/clearline/merchant/config";
import { isEvm, looksAlike } from "@/lib/clearline/merchant/poisoning";
import type { NetworkId } from "@/lib/clearline/merchant/types";
import {
  BudgetedChainClient, DEFAULT_CHAIN_BUDGET, LIVE_REQUEST_TIMEOUT_MS, NoChainClient, RecordingChainClient, liveChainClientFromEnv, type ChainBudget,
  type ChainTransferFact, type CheckedTransfer, type Evidence, type NonMatchingTokenFact, type VerifyChainClient, finalityPolicyFor,
} from "@/lib/clearline/merchant/chain";
import type { Env } from "@/lib/clearline/merchant/chain/guard";
import type { FreezeResult } from "@/lib/clearline/merchant/chain/freeze";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { networkConfigOf } from "./network-config";
import { anyOf, bulkInsert, setExcluded } from "./db/bulk";
import { can } from "./authz";
import { serverAudit } from "./control";
import { openRows, sealRows } from "./crypto/fields";
import { cipherFor } from "./crypto/org-keys";
import { AccessDenied, requireEntity, type TenantContext, withTenant } from "./tenant";
import { ChainRecordingRefused } from "./test-build";
import { DemoRecordingRefused } from "./demo-build";
import { DEMO_NOW } from "@/lib/clearline/demo/clock";

/**
 * rc7 phase 2: verify an entity's payments against CHAIN data. For every deposit address issued for its orders
 * (quotes and payment links) and every transaction a provider file claims, read the chain through the configured
 * client and store what it says as chain facts (source 'chain_client', with evidence: source, host, endpoint, fetched
 * at, block, block hash). A provider's claim stays a claim; the engine uses chain facts only.
 *
 * - A read that fails is stored as an `unavailable` chain read (network, address or tx hash, source, reason, time):
 *   those orders show "chain data unavailable" and are never matched; everything else reconciles.
 * - Finality: confirmations ≥ the network's confirmations_required, and a fact is stored as final only after a second
 *   read of its transaction returns the same block (and block hash when the source gives one).
 * - Cache: a transaction whose stored facts are all final is not read again. Nothing non-final is cached.
 * - v1: "chain data conflicting" (a primary and a fallback provider disagree) is stored as a `conflicting` read: those
 *   orders are a typed exception (M1.chain.conflicting), never matched.
 * - v1 reorg revert: when any read now reports a transaction that has a stored FINAL fact as reorged, missing, failed
 *   or conflicting (or returns its fact as not final), the fact goes back to not final, so a payment matched on it
 *   returns to review on the next reconciliation; an audit entry (`merchant_chain_final_reverted`, counts only)
 *   records it. Never silent.
 * - Clients: the recorded client (CLEARLINE_CHAIN_RECORDING; rc8: test builds only); the real readers only with
 *   CLEARLINE_CHAIN_LIVE=1 and keys (refused under tests and CI); otherwise every read is unavailable.
 * - Ledger-grade (docs/CHAIN_FINALITY.md): finality follows the per-network policy (finality.ts): the reader's own rule
 *   (Ethereum's finalized checkpoint, TRON's solidified block, a depth elsewhere) AND the network's depth floor
 *   (network_config, raised by CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS). Each fact records the rule applied and how
 *   many independent sources agreed on it (1 or 2, with the second source's host); each read records its sources.
 * - Ledger-grade reorg handling: a stored FINAL fact that a re-read now finds missing (no such transaction, failed,
 *   reorged, or the transaction without that log), in a different block or block hash, or any stored fact whose
 *   amount, sender, recipient or token contract now reads differently, is a reorg event: the fact goes (or stays) not
 *   final, so the payment matched on it reopens on this run's reconciliation; an exception (CHAIN-REORG-…, owner,
 *   plain-English reason, next step) is opened for a person and an audit entry (`merchant_chain_reorg_detected`)
 *   names it. A final fact missing from an address listing is read again by hash before anything is concluded.
 *   (A fact's stored values never change: trigger keep_chain_fact. A changed fact stays not final until a person acts.)
 * Logs and audit carry ids and counts only.
 */

const dbNetwork = (n: string): NetworkId => (n === "arbitrum-one" ? "arbitrum_one" : n) as NetworkId;
const DAY_MS = 86_400_000;
/** [ASSUMPTION] reads start one day before the earliest known time of the order (quote, link or invoice). */
const LOOKBACK_MS = DAY_MS;
const hashKey = (network: string, h: string) => `${network}|${network === "tron" ? h.toLowerCase().replace(/^0x/, "") : h.toLowerCase()}`;

/**
 * The client to use, from the server's environment. rc8: a recording (CLEARLINE_CHAIN_RECORDING) is honoured only in
 * a test build; anywhere else it is refused (src/server/test-build.ts). The test-build condition is written inline,
 * not called, so that `next build` without CLEARLINE_TEST_BUILD=1 sees the constant `false` and drops the branch.
 *
 * Demo build (src/server/demo-build.ts): a build made with CLEARLINE_DEMO_BUILD=1 also honours the recording, but
 * only for an organisation whose data mode is 'demo' (`dataMode`), and reads it at the demo clock (DEMO_NOW). For any
 * other organisation it refuses (DemoRecordingRefused). The demo condition is inline too, so a build without the
 * flag drops that branch and its marker.
 */
export function verifyClientFromEnv(env: Env = process.env, dataMode?: string): VerifyChainClient {
  // refused under tests / CI by its guard; each HTTP request and each provider call has a short deadline (budget.ts)
  if (env.CLEARLINE_CHAIN_LIVE === "1") return liveChainClientFromEnv(env, { timeoutMs: LIVE_REQUEST_TIMEOUT_MS, callTimeoutMs: DEFAULT_CHAIN_BUDGET.callMs });
  if (env.CLEARLINE_CHAIN_RECORDING) {
    if (process.env.CLEARLINE_NEXT_BUILD === "1" ? process.env.CLEARLINE_TEST_BUILD === "1" : process.env.VITEST === "true") {
      let recording: unknown;
      // the marker below exists only in this branch: the build check greps the server bundle for it
      try { recording = JSON.parse(readFileSync(env.CLEARLINE_CHAIN_RECORDING, "utf8")); } catch { throw new Error("clearline-chain-recording[test-build-only]: the recording file could not be read as JSON"); }
      return new RecordingChainClient(recording, { now: new Date().toISOString() });
    }
    if (process.env.CLEARLINE_NEXT_BUILD === "1" ? process.env.CLEARLINE_DEMO_BUILD === "1" : false) {
      if (dataMode !== "demo") throw new DemoRecordingRefused();
      let recording: unknown;
      // the marker below exists only in this branch: scripts/build/check-chain-recording.mjs --marker demo greps for it
      try { recording = JSON.parse(readFileSync(env.CLEARLINE_CHAIN_RECORDING, "utf8")); } catch { throw new Error("clearline-demo[demo-build-only]: the recording file could not be read as JSON"); }
      return new RecordingChainClient(recording, { now: DEMO_NOW });
    }
    throw new ChainRecordingRefused();
  }
  return new NoChainClient();
}

interface AddressTarget { network: NetworkId; address: string; fromMs: number }
interface ChainRead { network: NetworkId; address?: string; txHash?: string; status: "ok" | "unavailable" | "not_found" | "failed_transaction" | "reorged" | "conflicting"; reason?: string; evidence: Evidence[]; transfers: number }
/** A stored chain fact the chain now contradicts (ledger-grade reorg handling). */
interface ReorgEvent { network: NetworkId; txHash: string; logIndex: number; toAddress: string; wasFinal: boolean; what: string; signature: string }
/** v3 Step 2: one issuer freeze check of an address that sent or received a covered token. */
interface FreezeRead { network: NetworkId; tokenContract: string; address: string; result: FreezeResult }
type Fact = { kind: "transfer"; f: ChainTransferFact } | { kind: "lookalike"; f: NonMatchingTokenFact };

export interface VerifyResult {
  entityId: string; mode: VerifyChainClient["mode"]; addresses: number; transactions: number; cached: number; facts: number; final: number; pending: number; unavailable: number; conflicting: number; reverted: number; reorgs: number;
  /** feat/chain-live: why reads were unavailable (redacted reader reasons, at most 5), for the chain-check job's plain-English error. */
  unavailableReasons?: string[];
  /** feat/chain-live: the networks of the deposit addresses read and the transfers stored (no addresses), for the job's summary. */
  checked?: { networks: string[]; transfers: CheckedTransfer[] };
}

const factKey = (f: Fact) => `${f.f.network}|${f.f.txHash}|${f.f.logIndex ?? 0}`;

async function targetsOf(tx: Tx, orgId: string, entityId: string, orderIds?: readonly string[]) {
  const inv = (await tx.select({ orderId: t.invoices.orderId, issuedAt: t.invoices.issuedAt }).from(t.invoices)
    .where(and(eq(t.invoices.orgId, orgId), eq(t.invoices.entityId, entityId), ne(t.invoices.status, "void"))))
    // feat/chain-live: a chain-check job reads one payment's targets only
    .filter((i) => !orderIds || orderIds.includes(i.orderId));
  const issued = new Map(inv.map((i) => [i.orderId, i.issuedAt.getTime()]));
  const ids = [...issued.keys()];
  // v1 Phase 5.3: deposit addresses from their sealed copies
  const quotes = ids.length ? await openRows(tx, orgId, "merchant_quotes", await tx.select().from(t.merchantQuotes).where(and(eq(t.merchantQuotes.orgId, orgId), anyOf(t.merchantQuotes.orderId, ids)))) : [];
  const links = ids.length ? await openRows(tx, orgId, "payment_links", await tx.select().from(t.paymentLinks).where(and(eq(t.paymentLinks.orgId, orgId), anyOf(t.paymentLinks.orderId, ids)))) : [];
  const addresses = new Map<string, AddressTarget>();
  const orderOf = new Map<string, string>();
  const add = (network: string, address: string, at: Date | null | undefined, orderId: string) => {
    const n = dbNetwork(network);
    if (!orderOf.has(`${n}|${normAddress(n, address)}`)) orderOf.set(`${n}|${normAddress(n, address)}`, orderId);
    const fromMs = Math.min(at?.getTime() ?? Infinity, issued.get(orderId) ?? Infinity) - LOOKBACK_MS;
    const k = `${n}|${normAddress(n, address)}`;
    const prev = addresses.get(k);
    addresses.set(k, { network: n, address, fromMs: Math.min(prev?.fromMs ?? Infinity, Number.isFinite(fromMs) ? fromMs : 0) });
  };
  for (const q of quotes) add(q.network, q.depositAddress, q.createdAt, q.orderId);
  for (const l of links) add(l.network, l.depositAddress, l.createdAt, l.orderId);
  // v3 Step 10 (B41, PR 3/3): the entity's listed wallets (Setup → Wallets) are read too, from one day before the
  // earliest open invoice (or the wallet's listing, if earlier or there is none). A wallet belongs to no order: a
  // transfer to it that no provider record or deposit address explains reaches the engine as an unattributed receipt
  // for a person (with ranked candidates), never an automatic match. A chain-check job scoped to some payments
  // (`orderIds`) reads those payments' own addresses only.
  if (!orderIds) {
    const wallets = await tx.select({ network: t.entityWallets.network, address: t.entityWallets.address, createdAt: t.entityWallets.createdAt }).from(t.entityWallets)
      .where(and(eq(t.entityWallets.orgId, orgId), eq(t.entityWallets.entityId, entityId), eq(t.entityWallets.status, "active")));
    const firstInvoice = Math.min(...issued.values());
    for (const w of wallets) {
      const n = dbNetwork(w.network);
      const k = `${n}|${normAddress(n, w.address)}`;
      const fromMs = Math.min(firstInvoice, w.createdAt.getTime()) - LOOKBACK_MS;
      const prev = addresses.get(k);
      addresses.set(k, { network: n, address: prev?.address ?? w.address, fromMs: Math.min(prev?.fromMs ?? Infinity, fromMs) });
    }
  }
  let claims = await tx.selectDistinct({ network: t.chainTransfers.network, txHash: t.chainTransfers.txHash }).from(t.chainTransfers)
    .where(and(eq(t.chainTransfers.orgId, orgId), eq(t.chainTransfers.entityId, entityId), eq(t.chainTransfers.source, "provider_export")));
  // ledger-grade: the stored facts in full (addresses from their sealed copies), so a re-read can be compared with them
  let stored = await openRows(tx, orgId, "chain_transfers", await tx.select().from(t.chainTransfers)
    .where(and(eq(t.chainTransfers.orgId, orgId), eq(t.chainTransfers.entityId, entityId), eq(t.chainTransfers.source, "chain_client"))));
  if (orderIds) {
    // feat/chain-live: scoped to the payments' own deposit addresses: the transactions a provider file claims to them,
    // and the facts stored for them
    const mine = (network: string, to: string) => addresses.has(`${dbNetwork(network)}|${normAddress(dbNetwork(network), to)}`);
    const claimed = await openRows(tx, orgId, "chain_transfers", await tx.select().from(t.chainTransfers)
      .where(and(eq(t.chainTransfers.orgId, orgId), eq(t.chainTransfers.entityId, entityId), eq(t.chainTransfers.source, "provider_export"))));
    const keep = new Set(claimed.filter((c) => mine(c.network, c.toAddress)).map((c) => `${c.network}|${c.txHash}`));
    claims = claims.filter((c) => keep.has(`${c.network}|${c.txHash}`));
    stored = stored.filter((st) => mine(st.network, st.toAddress));
  }
  return { addresses: [...addresses.values()].sort((a, b) => (`${a.network}|${a.address}` < `${b.network}|${b.address}` ? -1 : 1)), claims, stored, orderOf };
}

/**
 * Read the chain for one entity and store the facts and reads. Never matches anything itself: run reconciliation
 * afterwards (runReconciliation does both).
 */
export async function verifyChainForEntity(ctx: TenantContext, entityId: string, chain: VerifyChainClient = verifyClientFromEnv(), opts: { now?: Date; env?: Env; budget?: ChainBudget;
  /** feat/chain-live: read only these payments' deposit addresses and the transactions claimed to them (a chain-check job). */ orderIds?: readonly string[] } = {}): Promise<VerifyResult> {
  if (!can(ctx.role, "merchant_reconcile")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  requireEntity(ctx, entityId);
  const tenant = { userId: ctx.userId, orgId: ctx.orgId };
  // every chain read of this run shares one time budget: what it cannot read in time is "unavailable", retried next run
  const client = new BudgetedChainClient(chain, opts.budget ?? DEFAULT_CHAIN_BUDGET);
  const now = opts.now ?? new Date();
  const env = opts.env ?? process.env;
  const { addresses, claims, stored, orderOf } = await withTenant(tenant, async (tx) => {
    const [ent] = await tx.select({ id: t.merchantEntities.id }).from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, entityId)));
    if (!ent) throw new AccessDenied(404, "Not found.");
    return targetsOf(tx, ctx.orgId, entityId, opts.orderIds);
  }, { read: true });
  const issued = new Set(addresses.map((a) => `${a.network}|${normAddress(a.network, a.address)}`));
  const toIssued = (network: string, to: string | undefined) => to !== undefined && issued.has(`${network}|${normAddress(network, to)}`);
  // A3: a claimed transaction that paid a look-alike of an issued address, or an issued address on another EVM network,
  // is kept as a fact too, so the engine can say so (address poisoning, wrong network); it is never credited
  const strayed = (network: string, to: string) => addresses.some((a) => (a.network === network && looksAlike(network, a.address, to))
    || (a.network !== network && isEvm(network) && isEvm(a.network) && normAddress(a.network, a.address) === normAddress(a.network, to)));
  const storedFinal = new Map<string, boolean>();
  for (const s of stored) { const k = hashKey(s.network, s.txHash); storedFinal.set(k, (storedFinal.get(k) ?? true) && s.finalised); }
  const storedByKey = new Map(stored.map((s) => [`${dbNetwork(s.network)}|${s.txHash}|${s.logIndex}`, s]));

  const reads: ChainRead[] = [];
  const facts = new Map<string, Fact>();
  const readTx = new Set<string>();
  /** ledger-grade: the log indexes each transaction read by hash returned (ok reads only), to see a vanished log */
  const txLogs = new Map<string, Set<number>>();
  /** ledger-grade: addresses whose listing this run answered (ok), with their windows */
  const listed = new Map<string, AddressTarget>();
  const keep = (f: Fact) => { if (!facts.has(factKey(f))) facts.set(factKey(f), f); };
  for (const a of addresses) {
    const o = await client.incoming(a.network, a.address, a.fromMs, now.getTime());
    if (o.status === "unavailable") { reads.push({ network: a.network, address: a.address, status: "unavailable", reason: o.reason, evidence: o.evidence, transfers: 0 }); continue; }
    reads.push({ network: a.network, address: a.address, status: "ok", evidence: o.evidence, transfers: o.transfers.length });
    listed.set(`${a.network}|${normAddress(a.network, a.address)}`, a);
    for (const f of o.transfers) keep({ kind: "transfer", f });
    for (const f of o.nonMatching) if (toIssued(f.network, f.to)) keep({ kind: "lookalike", f });
    for (const u of o.unresolved) reads.push({ network: a.network, txHash: u.txHash, status: u.status, reason: u.reason, evidence: [], transfers: 0 });
    // v1: a conflicting transaction to this address makes the address's read conflicting too, so the order it belongs
    // to is a typed exception (never "nothing arrived") even when no provider file names the transaction
    const clashes = o.unresolved.filter((u) => u.status === "conflicting");
    if (clashes.length) reads.push({ network: a.network, address: a.address, status: "conflicting", reason: `${clashes.length} transaction(s) to this address: ${clashes[0].reason}`, evidence: o.evidence, transfers: 0 });
  }
  let cached = 0;
  for (const c of claims) {
    const network = dbNetwork(c.network);
    const k = hashKey(network, c.txHash);
    if (storedFinal.get(k) === true) { cached++; continue; } // a transaction whose stored facts are all final is not read again
    const o = await client.transfer(network, c.txHash);
    readTx.add(k);
    if (o.status === "unavailable" || o.status === "not_found" || o.status === "failed_transaction" || o.status === "conflicting") {
      reads.push({ network, txHash: c.txHash, status: o.status, reason: o.reason, evidence: o.evidence, transfers: 0 });
      continue;
    }
    reads.push({ network, txHash: c.txHash, status: o.status === "reorged" ? "reorged" : "ok", ...(o.status === "reorged" ? { reason: o.reason } : {}), evidence: o.evidence, transfers: o.transfers.length });
    if (o.status === "ok") txLogs.set(k, new Set(o.transfers.map((x) => x.logIndex)));
    // Only transfers to an address issued for one of this entity's orders are this entity's facts.
    for (const f of o.transfers) if (toIssued(f.network, f.to) || strayed(f.network, f.to)) keep({ kind: "transfer", f: o.status === "reorged" ? { ...f, finalised: false } : f });
    if (o.status === "ok") for (const f of o.nonMatching) if (toIssued(f.network, f.to)) keep({ kind: "lookalike", f });
  }

  // Re-check before finalising: a fact that becomes final now is read again by transaction; the block must not move.
  for (const f of facts.values()) {
    if (f.kind !== "transfer" || !f.f.finalised) continue;
    const prior = storedByKey.get(factKey(f));
    if (prior?.finalised && prior.block === Number(f.f.blockNumber)) continue;
    const again = await client.transfer(f.f.network, f.f.txHash);
    const same = again.status === "ok" && again.transfers.some((x) => x.logIndex === f.f.logIndex && x.blockNumber === f.f.blockNumber
      && (x.blockHash === undefined || f.f.blockHash === undefined || x.blockHash === f.f.blockHash));
    if (!same) {
      f.f = { ...f.f, finalised: false };
      reads.push({ network: f.f.network, txHash: f.f.txHash, status: again.status === "unavailable" || again.status === "conflicting" ? again.status : "reorged", reason: again.status === "unavailable" || again.status === "conflicting" ? again.reason : "the transaction's block changed on the re-check before finalising (reorg)", evidence: again.evidence, transfers: 0 });
    }
  }

  // ledger-grade: a stored final fact to an address listed this run (in its window) that the listing did not return,
  // and that no read of this run covered, is read again by hash before anything is concluded
  const coveredTx = new Set([...reads.filter((r) => r.txHash).map((r) => hashKey(r.network, r.txHash!)), ...readTx]);
  for (const st of stored) {
    const network = dbNetwork(st.network);
    const a = listed.get(`${network}|${normAddress(network, st.toAddress)}`);
    const k = hashKey(network, st.txHash);
    if (!st.finalised || !a || facts.has(`${network}|${st.txHash}|${st.logIndex}`) || coveredTx.has(k)) continue;
    const at = st.blockTime.getTime();
    if (at < a.fromMs || at > now.getTime()) continue;
    coveredTx.add(k);
    const o = await client.transfer(network, st.txHash);
    readTx.add(k);
    if (o.status === "ok") {
      txLogs.set(k, new Set(o.transfers.map((x) => x.logIndex)));
      reads.push({ network, txHash: st.txHash, status: "ok", evidence: o.evidence, transfers: o.transfers.length });
      for (const f of o.transfers) if (toIssued(f.network, f.to)) keep({ kind: "transfer", f });
    } else reads.push({ network, txHash: st.txHash, status: o.status, reason: o.reason, evidence: o.evidence, transfers: 0 });
  }

  const required = (n: string) => NETWORKS.find((x) => x.network === n)?.confirmationsRequired ?? Number.MAX_SAFE_INTEGER;
  const counts = { facts: 0, final: 0, pending: 0 };
  // v1: stored final facts that a read in this run contradicts (reorged, missing, failed or conflicting)
  const contradicted = new Set(reads.filter((r) => r.txHash && (r.status === "reorged" || r.status === "not_found" || r.status === "failed_transaction" || r.status === "conflicting")).map((r) => hashKey(r.network, r.txHash!)));
  // ledger-grade: the reorg events (see the header). Conflicting reads are not reorgs: the engine's M1.chain.conflicting
  // exception covers a disagreement between sources.
  const removedBy = new Map(reads.filter((r) => r.txHash && (r.status === "reorged" || r.status === "not_found" || r.status === "failed_transaction")).map((r) => [hashKey(r.network, r.txHash!), r] as const));
  const reorgs: ReorgEvent[] = [];
  const missingLog = new Set<string>();
  for (const st of stored) {
    const network = dbNetwork(st.network);
    const key = `${network}|${st.txHash}|${st.logIndex}`;
    const hk = hashKey(network, st.txHash);
    const f = facts.get(key);
    const ev = (what: string, signature: string) => reorgs.push({ network, txHash: st.txHash, logIndex: st.logIndex, toAddress: st.toAddress, wasFinal: st.finalised, what, signature });
    if (f?.kind === "transfer") {
      const x = f.f;
      const changed = [
        ...(BigInt(st.amountBaseUnits) !== x.amountBaseUnits ? ["amount"] : []),
        ...(normAddress(network, st.toAddress) !== normAddress(network, x.to) ? ["recipient"] : []),
        ...(normAddress(network, st.fromAddress) !== normAddress(network, x.from) ? ["sender"] : []),
        ...(normAddress(network, st.tokenContract) !== normAddress(network, x.tokenContract) ? ["token contract"] : []),
      ];
      const hashMoved = !!st.blockHash && !!x.blockHash && st.blockHash.toLowerCase() !== x.blockHash.toLowerCase();
      const blockMoved = st.block !== Number(x.blockNumber);
      if (changed.length) {
        ev(`its ${changed.join(", ")} now read${changed.length === 1 ? "s" : ""} differently from when it was first stored`, `changed:${changed.join(",")}:${x.amountBaseUnits}:${normAddress(network, x.to)}:${x.blockNumber}`);
        f.f = { ...x, finalised: false };
      } else if (st.finalised && (hashMoved || blockMoved)) {
        ev(blockMoved ? `it moved from block ${st.block} to block ${x.blockNumber}` : `block ${st.block} now has a different block hash`, `moved:${x.blockNumber}:${x.blockHash ?? ""}`);
        f.f = { ...x, finalised: false };
      }
    } else if (st.finalised && removedBy.has(hk)) {
      const r = removedBy.get(hk)!;
      ev(r.status === "not_found" ? "the chain no longer has the transaction" : r.status === "failed_transaction" ? "the transaction now reads as failed" : "the transaction was reorganised out of its block", `removed:${r.status}:${st.block}`);
    } else if (st.finalised && txLogs.get(hk) && !txLogs.get(hk)!.has(st.logIndex)) {
      missingLog.add(key);
      ev(`the transaction no longer has log ${st.logIndex}`, `missing-log:${st.block}`);
    }
  }
  // v3 Step 2: issuer freeze checks (USDT/USDC freeze lists) on the recipient and sender of every transfer fact on a
  // covered token, once per (network, token, address). Stored as chain_reads with purpose "issuer_freeze"; the
  // engine holds a payment whose address is frozen or could not be checked (issuer-freeze.ts). Read-only (eth_call).
  const freezeReads: FreezeRead[] = [];
  if (chain.issuerFreeze) {
    const seen = new Set<string>();
    for (const f of facts.values()) {
      if (f.kind !== "transfer") continue;
      for (const address of [f.f.to, f.f.from]) {
        if (!address) continue;
        const k = `${f.f.network}|${normAddress(f.f.network, f.f.tokenContract)}|${normAddress(f.f.network, address)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const r = await client.issuerFreeze(f.f.network, f.f.tokenContract, address);
        if (r) freezeReads.push({ network: f.f.network, tokenContract: f.f.tokenContract, address, result: r });
      }
    }
  }
  let reverted = 0;
  const checked: CheckedTransfer[] = [];
  await withTenant(tenant, async (tx) => {
    const netRows = await networkConfigOf(tx, ctx.orgId);
    // ledger-grade: the policy's depth floor (network_config, raised by CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS)
    const requiredOf = (n: string) => finalityPolicyFor(n, netRows.find((x) => dbNetwork(x.network) === n)?.confirmationsRequired ?? required(n), env).confirmations;
    const rows: (typeof t.chainTransfers.$inferInsert)[] = [];
    for (const f of [...facts.values()].sort((a, b) => (factKey(a) < factKey(b) ? -1 : 1))) {
      const ev = f.f.evidence[0] ?? { source: "recording", host: "unknown", method: "unknown", fetchedAt: now.toISOString() };
      const evidence = { evidenceSource: ev.source, evidenceHost: ev.host, evidenceEndpoint: ev.method, fetchedAt: new Date(ev.fetchedAt) };
      let row: typeof t.chainTransfers.$inferInsert;
      if (f.kind === "transfer") {
        const x = f.f;
        // finality per network_config: the stored rule wins over the reader's default
        const finalised = x.finalised && x.confirmations >= BigInt(requiredOf(x.network));
        // ledger-grade: how many independent sources agreed, and the second one (host only)
        const two = x.sources === 2 && x.sourceHosts?.[1] !== undefined;
        const second = two ? x.evidence.find((e) => e.host === x.sourceHosts![1]) : undefined;
        const sourcing = { sourceCount: two ? 2 : 1, secondEvidenceSource: two ? second?.source ?? "unknown" : null, secondEvidenceHost: two ? x.sourceHosts![1] : null, finalityRule: finalised ? x.finalityRule ?? "depth" : null };
        row = {
          orgId: ctx.orgId, network: x.network, txHash: x.txHash, logIndex: x.logIndex, tokenContract: x.tokenContract, fromAddress: x.from, toAddress: x.to,
          amountBaseUnits: x.amountBaseUnits.toString(), decimals: x.decimals, block: Number(x.blockNumber), blockTime: new Date(x.timestamp),
          confirmations: Number(x.confirmations > 2_000_000_000n ? 2_000_000_000n : x.confirmations), finalised, source: "chain_client", entityId,
          claimedSymbol: x.symbol, blockHash: x.blockHash ?? ev.blockHash ?? null, ...(x.priorHops?.length ? { priorHops: x.priorHops.map((h) => ({ ...h })) } : {}), ...evidence, ...sourcing,
        };
        counts[finalised ? "final" : "pending"]++;
        checked.push({ network: x.network, tokenContract: x.tokenContract, amountBaseUnits: x.amountBaseUnits, confirmations: x.confirmations, finalised });
        if (!finalised && storedByKey.get(factKey(f))?.finalised) reverted++;
      } else {
        const x = f.f;
        if (!x.rawAmount || x.rawAmount <= 0n || !x.from || !x.to) continue;
        checked.push({ network: x.network, tokenContract: x.contract, amountBaseUnits: x.rawAmount, confirmations: 0n, finalised: false });
        row = {
          orgId: ctx.orgId, network: x.network, txHash: x.txHash, logIndex: x.logIndex ?? 0, tokenContract: x.contract, fromAddress: x.from, toAddress: x.to,
          // [ASSUMPTION] a look-alike listing carries no decimals or block time: the claimed decimals (or 0) and the read time are recorded
          amountBaseUnits: x.rawAmount.toString(), decimals: x.claimedDecimals ?? 0, block: Number(ev.blockNumber ?? 0n), blockTime: new Date(ev.fetchedAt),
          confirmations: 0, finalised: false, source: "chain_client", entityId, claimedSymbol: x.claimedSymbol ?? null, blockHash: ev.blockHash ?? null, ...evidence,
        };
      }
      counts.facts++;
      rows.push(row);
    }
    // rc7 phase 3b: written in chunks (same rows, same order); facts stay as first read (trigger 0007); only
    // confirmations, finality, block and evidence of the latest read change
    // v1 phase 3: bulk statements (db/bulk.ts), the same rows and conflict handling
    // v1 Phase 5.3: addresses sealed on insert; a transfer seen again keeps the sealed values it was first written with
    // (the conflict update sets none of the sealed columns)
    const cipher = rows.length || freezeReads.length || reads.some((r) => r.address !== undefined) ? await cipherFor(tx, ctx.orgId, "write") : null;
    const sealed = await sealRows(tx, ctx.orgId, "chain_transfers", rows, cipher);
    await bulkInsert(tx, t.chainTransfers, sealed, { chunk: 2_000, onConflict: { target: ["org_id", "network", "tx_hash", "log_index", "source"],
      set: setExcluded(["confirmations", "finalised", "block", "block_hash", "evidence_source", "evidence_host", "evidence_endpoint", "fetched_at",
        "source_count", "second_evidence_source", "second_evidence_host", "finality_rule"]) } });
    const readRows = await sealRows(tx, ctx.orgId, "chain_reads", reads.map((r) => ({
      // the id is made here (not by the column default) because a sealed address is bound to its row's id
      orgId: ctx.orgId, id: randomUUID(), entityId, network: r.network, address: r.address ?? null, txHash: r.txHash ?? null, status: r.status, reason: r.reason?.slice(0, 500) ?? null,
      source: r.evidence[0]?.source ?? client.mode, host: r.evidence[0]?.host ?? null, endpoint: r.evidence[0]?.method ?? null, transfers: r.transfers, at: now,
      ...readSources(r.evidence),
    })), cipher);
    await bulkInsert(tx, t.chainReads, readRows);
    if (freezeReads.length) {
      const freezeRows = await sealRows(tx, ctx.orgId, "chain_reads", freezeReads.map(({ network, tokenContract, address, result: r }) => {
        const known = r.status !== "unknown";
        return {
          orgId: ctx.orgId, id: randomUUID(), entityId, network, address, txHash: null, purpose: "issuer_freeze", tokenContract: tokenContract.slice(0, 120),
          status: known ? "ok" : "unavailable", freezeStatus: known ? r.status : null, reason: known ? null : r.reason.slice(0, 500),
          source: r.evidence[0]?.source ?? client.mode, host: r.evidence[0]?.host ?? null, endpoint: r.evidence[0]?.method ?? null, transfers: 0, at: now,
          ...readSources(r.evidence),
        };
      }), cipher);
      await bulkInsert(tx, t.chainReads, freezeRows);
    }
    // v1: a stored final fact this run did not re-store, but a read contradicts, goes back to not final too
    const written = new Set([...facts.values()].map(factKey));
    for (const st of stored) {
      const sk = `${dbNetwork(st.network)}|${st.txHash}|${st.logIndex}`;
      if (!st.finalised || written.has(sk) || !(contradicted.has(hashKey(st.network, st.txHash)) || missingLog.has(sk))) continue;
      await tx.update(t.chainTransfers).set({ finalised: false, confirmations: 0 }).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.network, st.network),
        eq(t.chainTransfers.txHash, st.txHash), eq(t.chainTransfers.logIndex, st.logIndex), eq(t.chainTransfers.source, "chain_client")));
      reverted++;
    }
    if (reverted > 0) {
      await serverAudit(tx, ctx, "merchant_chain_final_reverted", "merchant_entity", entityId,
        `Chain re-read: ${reverted} final chain transfer(s) returned to not final (reorg, missing, failed or conflicting chain data); payments matched on them go back to review`,
        { mode: client.mode, reverted });
    }
    await recordReorgs(tx, ctx, entityId, reorgs, orderOf, now);
    const unavailable = reads.filter((r) => r.status === "unavailable").length;
    const conflicting = reads.filter((r) => r.status === "conflicting").length;
    await serverAudit(tx, ctx, "merchant_chain_verified", "merchant_entity", entityId,
      `Chain verified (${client.mode}): ${addresses.length} address(es), ${readTx.size} transaction(s) read, ${cached} cached final; ${counts.facts} fact(s), ${counts.final} final, ${counts.pending} not final; ${unavailable} read(s) unavailable; ${conflicting} conflicting; ${reverted} final reverted`,
      { mode: client.mode, addresses: addresses.length, transactions: readTx.size, cached, ...counts, unavailable, conflicting, reverted });
  });
  return { entityId, mode: client.mode, addresses: addresses.length, transactions: readTx.size, cached, ...counts, unavailable: reads.filter((r) => r.status === "unavailable").length, conflicting: reads.filter((r) => r.status === "conflicting").length, reverted, reorgs: reorgs.length,
    checked: { networks: [...new Set(addresses.map((a) => a.network))], transfers: checked },
    unavailableReasons: [...new Set(reads.filter((r) => r.status === "unavailable").map((r) => r.reason ?? "unavailable"))].slice(0, 5) };
}

/** ledger-grade: a read's distinct source hosts (1 or 2; the second one's host), or nothing when it has no evidence. */
function readSources(evidence: Evidence[]): { sourceCount: number | null; secondHost: string | null } {
  const hosts = [...new Set(evidence.map((e) => e.host))];
  return { sourceCount: hosts.length ? Math.min(hosts.length, 2) : null, secondHost: hosts[1] ?? null };
}

/** The exception id of one reorg event: the same event read again on a later run is the same exception. */
export const reorgExceptionId = (e: Pick<ReorgEvent, "network" | "txHash" | "logIndex" | "signature">) =>
  `CHAIN-REORG-${createHash("sha256").update(`${e.network}|${e.txHash.toLowerCase()}|${e.logIndex}|${e.signature}`).digest("hex").slice(0, 16)}`;
export const REORG_EXCEPTION_PREFIX = "CHAIN-REORG-";
const NETWORK_NAME = (n: string) => NETWORKS.find((x) => x.network === n)?.name ?? n;

/**
 * ledger-grade: one exception per reorg event (owner, plain-English reason, next step), opened once (the same event
 * on a later run changes nothing), and one audit entry per exception opened. The reason names the transaction by a
 * short prefix only, never an address.
 */
async function recordReorgs(tx: Tx, ctx: TenantContext, entityId: string, events: ReorgEvent[], orderOf: Map<string, string>, now: Date) {
  for (const e of events) {
    const id = reorgExceptionId(e);
    const orderId = orderOf.get(`${e.network}|${normAddress(e.network, e.toAddress)}`) ?? null;
    const reason = `Chain reorganisation: the ${NETWORK_NAME(e.network)} transfer in transaction ${e.txHash.slice(0, 12)}… (log ${e.logIndex}) ${e.wasFinal ? "was final, but" : "was seen, but"} ${e.what}. `
      + `${orderId ? `Payment ${orderId}` : "No payment"} is no longer chain-verified by it; Clearline treats it as not final and nothing is counted as received from it.`;
    const nextStep = "Check the transaction on a block explorer and with the chain data provider(s). Clearline re-reads it on every run; once the chain shows it final again (or a person records what happened), resolve this exception.";
    const ins = await tx.insert(t.reconExceptions).values({ orgId: ctx.orgId, id, orderId, entityId, ownerRole: "Payment Operations", reason: reason.slice(0, 1000), nextStep, status: "open", openedAt: now })
      .onConflictDoNothing().returning({ id: t.reconExceptions.id });
    if (!ins.length) continue;
    await serverAudit(tx, ctx, "merchant_chain_reorg_detected", "recon_exception", id,
      `Chain reorganisation detected on ${NETWORK_NAME(e.network)}: a ${e.wasFinal ? "final" : "stored"} chain transfer changed or vanished; exception ${id} opened${orderId ? ` for payment ${orderId}, which returns to review` : ""}`,
      { network: e.network, orderId, wasFinal: e.wasFinal, exceptionId: id });
  }
}

/**
 * v4 M1 part 4: the continuous reader found that the chain replaced blocks. Facts resting on them stop being final in
 * the same transaction as the rollback, with the same audit entry and exception as a re-read that finds it here, so a
 * payment matched on one goes back to review. Returns how many were taken back.
 */
export async function takeBackFacts(tx: Tx, ctx: TenantContext, entityId: string, network: NetworkId, gone: readonly { txHash: string; logIndex: number; blockHash: string }[], now: Date): Promise<number> {
  const C = t.chainTransfers;
  const of = (x: { txHash: string; logIndex: number }) => `${x.txHash}|${x.logIndex}`;
  const blockOf = new Map(gone.map((g) => [of(g), g.blockHash]));
  const facts = gone.length ? await tx.select().from(C).where(and(eq(C.orgId, ctx.orgId), eq(C.entityId, entityId), eq(C.network, network), eq(C.source, "chain_client"), eq(C.finalised, true),
    anyOf(C.txHash, [...new Set(gone.map((g) => g.txHash))]))) : [];
  // a fact already read in the replacing block does not rest on the replaced one
  const back = facts.filter((f) => blockOf.has(of(f)) && (f.blockHash === null || f.blockHash === blockOf.get(of(f))));
  for (const f of back) {
    await tx.update(C).set({ finalised: false, confirmations: 0 }).where(and(eq(C.orgId, ctx.orgId), eq(C.network, network), eq(C.txHash, f.txHash), eq(C.logIndex, f.logIndex), eq(C.source, "chain_client")));
  }
  if (!back.length) return 0;
  await serverAudit(tx, ctx, "merchant_chain_final_reverted", "merchant_entity", entityId,
    `The chain replaced blocks: ${back.length} final chain transfer(s) returned to not final; payments matched on them go back to review`, { mode: "continuous", reverted: back.length });
  const { orderOf } = await targetsOf(tx, ctx.orgId, entityId);
  await recordReorgs(tx, ctx, entityId, (await openRows(tx, ctx.orgId, "chain_transfers", back)).map((f) => ({
    network, txHash: f.txHash, logIndex: f.logIndex, toAddress: f.toAddress, wasFinal: true, what: `the chain replaced its block ${f.block}`, signature: `removed:reorged:${f.block}`,
  })), orderOf, now);
  return back.length;
}

/** The organisation's data mode (sample, live or demo); undefined when the row is not visible. */
export async function orgDataMode(ctx: TenantContext): Promise<string | undefined> {
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const [o] = await tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId));
    return o?.dataMode;
  }, { read: true });
}

/** Whether the organisation holds live (uploaded) data. */
export async function isLiveOrg(ctx: TenantContext): Promise<boolean> {
  return (await orgDataMode(ctx)) === "live";
}
