/** v4 M1: an IngestStore in memory, with the same refusals the database makes. For tests and for trying a wallet. */
import { type IngestAudit, type IngestCommit, type IngestStore, StreamMovedError, type StoredTransfer, type StreamState, transferKey } from "./model";

export class MemoryIngestStore implements IngestStore {
  state: StreamState | null = null;
  readonly rows = new Map<string, StoredTransfer>();
  readonly audit: IngestAudit[] = [];

  async load() { return this.state; }

  async active(fromBlock: bigint, toBlock: bigint) {
    return [...this.rows.values()].filter((r) => !r.rolledBack && r.blockNumber >= fromBlock && r.blockNumber <= toBlock);
  }

  async commit(c: IngestCommit) {
    if ((this.state?.version ?? 0) !== c.expectVersion || c.state.version !== c.expectVersion + 1) throw new StreamMovedError();
    const next = new Map(this.rows);
    const must = (k: string) => { const r = next.get(k); if (!r) throw new Error("no such transfer"); return r; };
    for (const k of c.rollBack) next.set(k, { ...must(k), rolledBack: true, final: false });
    for (const t of c.add) {
      const k = transferKey(t), had = next.get(k);
      if (had && !had.rolledBack && had.blockHash !== t.blockHash) throw new Error("the same transfer in two blocks at once");
      if (!had || had.rolledBack) next.set(k, { ...t, final: false, rolledBack: false });
    }
    for (const k of c.finalise) next.set(k, { ...must(k), final: true });
    this.rows.clear();
    for (const [k, v] of next) this.rows.set(k, v);
    this.state = c.state;
    this.audit.push(...c.audit);
  }
}
