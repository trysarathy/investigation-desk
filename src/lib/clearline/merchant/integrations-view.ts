/**
 * v4 M3b: the Integrations screen's pure rules: what each connection's stored state means in plain words, and one log of
 * everything that came in or went out. Only what is stored is shown; nothing here claims a live sync.
 */
export type Tone = "ok" | "warn" | "bad" | "neutral";
export type LedgerName = "xero" | "qbo";
export const LEDGER_NAME: Record<LedgerName, string> = { xero: "Xero", qbo: "QuickBooks Online" };

export interface LedgerFacts { id: string; provider: LedgerName; status: string; env: string; tenantName: string | null; connectedAt: string | null; lastRefreshedAt: string | null; reconnectReason: string | null }
export interface LedgerRow { provider: LedgerName | "netsuite"; name: string; status: string; tone: Tone; organisation: string | null; at: string | null; note: string }

const LEDGER_STATUS: Record<string, [string, Tone]> = { active: ["Connected", "ok"], choose_tenant: ["Choose the organisation", "warn"], needs_reconnect: ["Reconnect needed", "bad"] };

/**
 * B248 (brief architecture 7: "QuickBooks and NetSuite stubbed behind the same interface"): NetSuite has an interface
 * only (`src/lib/accounting/providers/netsuite.ts`, every call refuses), so its row says so and never offers a connection.
 */
export const NETSUITE_ROW: LedgerRow = { provider: "netsuite", name: "NetSuite", status: "Not built yet", tone: "neutral", organisation: null, at: null, note: "Designed, not built. Nothing is read from NetSuite or written to it." };

/** One row per ledger Clearline can connect to, connected or not, then NetSuite (B248). `available`: this server has ledger connections switched on. */
export function ledgerRows(conns: readonly LedgerFacts[], available: boolean, postingOn: boolean): LedgerRow[] {
  return [...ledgerConnectRows(conns, available, postingOn), NETSUITE_ROW];
}

function ledgerConnectRows(conns: readonly LedgerFacts[], available: boolean, postingOn: boolean): LedgerRow[] {
  return (["xero", "qbo"] as const).map((provider) => {
    const c = [...conns].reverse().find((x) => x.provider === provider && x.status !== "disconnected");
    const writes = provider === "qbo" ? "Reads invoices. Journals go by file." : postingOn ? "Reads invoices. Posts only what a person approves." : "Reads invoices. Posting is off.";
    if (!c) return { provider, name: LEDGER_NAME[provider], status: available ? "Not connected" : "Off on this server", tone: "neutral", organisation: null, at: null, note: writes };
    const [status, tone] = LEDGER_STATUS[c.status] ?? [c.status, "neutral" as Tone];
    return { provider, name: LEDGER_NAME[provider], status, tone, organisation: c.tenantName ? `${c.tenantName}${c.env === "standin" ? " (stand-in)" : " (sandbox)"}` : null, at: c.lastRefreshedAt ?? c.connectedAt, note: c.status === "needs_reconnect" ? c.reconnectReason ?? writes : writes };
  });
}

export interface SyncRow { id: string; at: string; direction: "In" | "Out"; system: string; what: string; result: string; tone: Tone; detail: string; entityId: string | null; href: string }
export interface UploadFacts { id: string; at: string; type: string; name: string; status: string; statusLabel: string; /** Rows that go in, with or without a warning. */ accepted: number; rejected: number; entityId: string | null }
export interface PostingFacts { id: string; proposalId: string; connectionId: string; status: string; error: string | null; attempts: number; updatedAt: string; entityId: string | null }
/** B246: one stored custodian or exchange file (B239): every movement one import stored shares its import time. */
export interface OffchainFileFacts { kind: "custodian" | "exchange"; source: string; importedAt: string; movements: number; entityId: string }
export interface DraftFacts { id: string; proposalId: string; connectionId: string; status: string; attempts: number; createdAt: string; entityId: string | null }

const POSTING: Record<string, [string, Tone]> = { posted: ["Posted", "ok"], sending: ["Sending", "warn"], refused: ["Not posted", "bad"], failed: ["Failed", "bad"], partly_posted: ["Partly posted", "bad"] };
const DRAFT: Record<string, [string, Tone]> = { drafted: ["Draft written", "ok"], failed: ["Failed", "bad"] };
const LEDGER = "/control/merchant/ledger";
const OFFCHAIN_SYSTEM = { custodian: "Custodian file", exchange: "Exchange file" } as const;

/** Files in, journals out, newest first. A result word this list does not know is shown as stored, never as a success. */
export function syncLog(i: { uploads: readonly UploadFacts[]; postings: readonly PostingFacts[]; drafts: readonly DraftFacts[]; connections: readonly Pick<LedgerFacts, "id" | "provider">[]; offchain?: readonly OffchainFileFacts[] }): SyncRow[] {
  const system = (id: string) => { const c = i.connections.find((x) => x.id === id); return c ? LEDGER_NAME[c.provider] : "Accounting system"; };
  const tries = (n: number) => (n > 1 ? `${n} tries` : "");
  return [
    ...i.uploads.map((u): SyncRow => ({ id: `upload:${u.id}`, at: u.at, direction: "In", system: u.type, what: u.name, result: u.statusLabel, entityId: u.entityId, href: `/control/merchant/uploads/${encodeURIComponent(u.id)}`,
      tone: u.status === "confirmed" || u.status === "normalised" ? (u.rejected ? "warn" : "ok") : u.status === "rejected" ? "bad" : "neutral",
      detail: u.status === "stored" || u.status === "mapped" ? "" : [`${u.accepted.toLocaleString("en-US")} rows accepted`, ...(u.rejected ? [`${u.rejected.toLocaleString("en-US")} rejected`] : [])].join(", ") })),
    // B246: a custodian or exchange file is stored whole or refused whole (B239), so a stored one is only ever "Stored"
    ...(i.offchain ?? []).map((f): SyncRow => ({ id: `offchain:${f.kind}:${f.entityId}:${f.source}:${f.importedAt}`, at: f.importedAt, direction: "In", system: OFFCHAIN_SYSTEM[f.kind], what: f.source, result: "Stored", tone: "ok",
      detail: `${f.movements.toLocaleString("en-US")} ${f.movements === 1 ? "movement" : "movements"}`, entityId: f.entityId, href: "/control/merchant/wallets?tab=custodian" })),
    ...i.postings.map((p): SyncRow => { const [result, tone] = POSTING[p.status] ?? [p.status, "neutral" as Tone]; return { id: `posting:${p.id}`, at: p.updatedAt, direction: "Out", system: system(p.connectionId), what: p.proposalId, result, tone, detail: [p.error ?? "", tries(p.attempts)].filter(Boolean).join(" · "), entityId: p.entityId, href: LEDGER }; }),
    ...i.drafts.map((d): SyncRow => { const [result, tone] = DRAFT[d.status] ?? [d.status, "neutral" as Tone]; return { id: `draft:${d.id}`, at: d.createdAt, direction: "Out", system: system(d.connectionId), what: d.proposalId, result, tone, detail: tries(d.attempts), entityId: d.entityId, href: LEDGER }; }),
  ].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

export const SYNC_LOG_CSV_HEADER = ["time_utc", "direction", "system", "what", "result", "detail"] as const;
/**
 * Integrations "Export CSV" of the sync log (B142): the rows the screen lists, in its order (newest first), same words.
 * Ids and file names only, never a file's contents. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function syncLogCsvRows(rows: readonly SyncRow[]): string[][] {
  return [[...SYNC_LOG_CSV_HEADER], ...rows.map((r) => [r.at, r.direction, r.system, r.what, r.result, r.detail])];
}
