import { bigint, boolean, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const block = (name: string) => bigint(name, { mode: "bigint" });

/** v4 M1 (drizzle/0120): how far one watched wallet has been read on one chain. */
export const chainStreams = pgTable("chain_streams", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  entityId: text("entity_id").notNull(),
  walletId: uuid("wallet_id").notNull(),
  chainId: bigint("chain_id", { mode: "number" }).notNull(),
  version: integer("version").notNull(),
  startBlock: block("start_block").notNull(),
  cursorBlock: block("cursor_block").notNull(),
  finalBlock: block("final_block").notNull(),
  headBlock: block("head_block").notNull(),
  /** Newest first; block numbers as decimal text. */
  checkpoints: jsonb("checkpoints").$type<{ number: string; hash: string }[]>().notNull(),
  savedAt: ts("saved_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.walletId, t.chainId] })]);

/** Every transfer read, with its raw log. Only `final` and `rolledBackAt` ever change (trigger keep_chain_event). */
export const chainEvents = pgTable("chain_events", {
  orgId: uuid("org_id").notNull(),
  entityId: text("entity_id").notNull(),
  walletId: uuid("wallet_id").notNull(),
  chainId: bigint("chain_id", { mode: "number" }).notNull(),
  txHash: text("tx_hash").notNull(),
  logIndex: integer("log_index").notNull(),
  blockHash: text("block_hash").notNull(),
  blockNumber: block("block_number").notNull(),
  blockAt: ts("block_at").notNull(),
  tokenContract: text("token_contract").notNull(),
  symbol: text("symbol").notNull(),
  decimals: integer("decimals").notNull(),
  amountBaseUnits: numeric("amount_base_units", { precision: 78, scale: 0 }).notNull(),
  fromAddress: text("from_address").notNull(),
  fromAddressEnc: text("from_address_enc"),
  fromAddressBidx: text("from_address_bidx"),
  raw: jsonb("raw").notNull(),
  rawEnc: text("raw_enc"),
  final: boolean("final").notNull().default(false),
  rolledBackAt: ts("rolled_back_at"),
  readAt: ts("read_at").notNull().defaultNow(),
}, (t) => [primaryKey({ name: "chain_events_pk", columns: [t.orgId, t.walletId, t.chainId, t.txHash, t.logIndex, t.blockHash] })]);

/** v4 M1 (drizzle/0121): the last try to read a wallet, for the worker's waits and the sync-status panel. */
export const chainStreamTries = pgTable("chain_stream_tries", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  entityId: text("entity_id").notNull(),
  walletId: uuid("wallet_id").notNull(),
  chainId: bigint("chain_id", { mode: "number" }).notNull(),
  triedAt: ts("tried_at").notNull(),
  nextTryAt: ts("next_try_at").notNull(),
  failures: integer("failures").notNull().default(0),
  error: text("error"),
}, (t) => [primaryKey({ columns: [t.orgId, t.walletId, t.chainId] })]);
