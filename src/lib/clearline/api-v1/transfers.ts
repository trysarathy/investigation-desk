import { formatUnits } from "@/lib/chain/abi";
import { trimUnits } from "../merchant/overview";

/**
 * v4 M5 part 2: the public shape of a transfer in /v1, and its page cursor. Pure. Amounts are strings: exact base units
 * and the exact decimal, never a float. The symbol comes from the issuer-contract list, never from the token itself.
 */
export interface TransferRecord {
  network: string; txHash: string; logIndex: number; tokenContract: string; fromAddress: string; toAddress: string; amountBaseUnits: string; decimals: number;
  block: number; blockTime: Date; confirmations: number; finalised: boolean; source: string; entityId: string | null;
}
export function apiTransfer(f: TransferRecord, symbol: string | null) {
  return {
    id: `${f.network}:${f.txHash}:${f.logIndex}`, network: f.network, tx_hash: f.txHash, log_index: f.logIndex, entity_id: f.entityId,
    token: { contract: f.tokenContract, symbol, decimals: f.decimals },
    amount: trimUnits(formatUnits(BigInt(f.amountBaseUnits), f.decimals)), amount_base_units: BigInt(f.amountBaseUnits).toString(),
    from: f.fromAddress, to: f.toAddress, block: f.block, block_time: f.blockTime.toISOString(), confirmations: f.confirmations, final: f.finalised,
    /** chain_client = read from the chain; the other two are recorded or fictional sample data. */
    source: f.source,
  };
}
export type ApiTransfer = ReturnType<typeof apiTransfer>;

export interface Cursor { at: string; network: string; tx: string; log: number }
export const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify([c.at, c.network, c.tx, c.log]), "utf8").toString("base64url");
export function decodeCursor(s: string): Cursor | null {
  try {
    const v = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown;
    if (!Array.isArray(v) || v.length !== 4) return null;
    const [at, network, tx, log] = v as unknown[];
    if (typeof at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at) || Number.isNaN(Date.parse(at))) return null;
    if (typeof network !== "string" || typeof tx !== "string" || network.length > 40 || tx.length > 120 || !Number.isInteger(log) || Math.abs(log as number) > 2 ** 31 - 1) return null;
    return { at, network, tx, log: log as number };
  } catch { return null; }
}
