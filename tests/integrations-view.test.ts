import { describe, expect, it } from "vitest";
import { ledgerRows, syncLog, type LedgerFacts } from "@/lib/clearline/merchant/integrations-view";

const conn = (over: Partial<LedgerFacts> = {}): LedgerFacts => ({ id: "c1", provider: "xero", status: "active", env: "sandbox", tenantName: "Demo Co", connectedAt: "2026-12-01T00:00:00.000Z", lastRefreshedAt: null, reconnectReason: null, ...over });

describe("accounting systems (v4 Integrations)", () => {
  it("lists every ledger, and says it is off or not connected rather than leaving it out", () => {
    expect(ledgerRows([], false, false).map((r) => [r.name, r.status])).toEqual([["Xero", "Off on this server"], ["QuickBooks Online", "Off on this server"], ["NetSuite", "Not built yet"]]);
    expect(ledgerRows([conn({ status: "disconnected" })], true, false)[0]).toMatchObject({ status: "Not connected", tone: "neutral", organisation: null });
  });
  it("takes the newest live connection and shows why it needs a reconnect", () => {
    const [x] = ledgerRows([conn({ id: "old", tenantName: "Old" }), conn({ status: "needs_reconnect", reconnectReason: "Access was revoked in Xero." })], true, false);
    expect(x).toMatchObject({ status: "Reconnect needed", tone: "bad", organisation: "Demo Co (sandbox)", note: "Access was revoked in Xero." });
  });
  it("lists NetSuite as not built, whatever is connected or switched on (B248)", () => {
    for (const [conns, on] of [[[], false], [[conn()], true]] as const) {
      const n = ledgerRows(conns, on, on).at(-1)!;
      expect(n).toMatchObject({ provider: "netsuite", status: "Not built yet", tone: "neutral", organisation: null, at: null });
      expect(n.note).toMatch(/not built/i);
      expect(n.note).not.toMatch(/\b(reads|posts|connected)\b/i);
    }
  });
  it("never says Xero posts while posting is off", () => {
    expect(ledgerRows([conn()], true, false)[0].note).toBe("Reads invoices. Posting is off.");
    expect(ledgerRows([conn()], true, true)[0].note).toMatch(/only what a person approves/);
  });
});

describe("sync log", () => {
  const upload = { id: "u1", at: "2026-12-02T00:00:00.000Z", type: "Bank statement", name: "nov.csv", status: "normalised", statusLabel: "In reconciliation", accepted: 1200, rejected: 0, entityId: "E1" };
  const post = { id: "p1", proposalId: "JP-1", connectionId: "c1", status: "failed", error: "Xero refused it.", attempts: 3, updatedAt: "2026-12-03T00:00:00.000Z", entityId: "E1" };
  it("is one list, newest first, with the reason and the tries of a failure", () => {
    const log = syncLog({ uploads: [upload, { ...upload, id: "u2", rejected: 2 }, { ...upload, id: "u3", status: "rejected" }], postings: [post], drafts: [{ id: "d1", proposalId: "JP-2", connectionId: "gone", status: "drafted", attempts: 1, createdAt: "2026-12-01T00:00:00.000Z", entityId: "E1" }], connections: [{ id: "c1", provider: "xero" }] });
    expect(log.map((r) => [r.id, r.direction, r.system, r.tone])).toEqual([["posting:p1", "Out", "Xero", "bad"], ["upload:u1", "In", "Bank statement", "ok"], ["upload:u2", "In", "Bank statement", "warn"], ["upload:u3", "In", "Bank statement", "bad"], ["draft:d1", "Out", "Accounting system", "ok"]]);
    expect(log[0].detail).toBe("Xero refused it. · 3 tries");
    expect(log[2].detail).toBe("1,200 rows accepted, 2 rejected");
  });
  it("says nothing about rows before a file is checked", () => {
    expect(syncLog({ uploads: [{ ...upload, status: "stored", accepted: 0 }], postings: [], drafts: [], connections: [] })[0]).toMatchObject({ detail: "", tone: "neutral" });
  });
  it("shows a result it does not know as stored, never as a success", () => {
    expect(syncLog({ uploads: [], postings: [{ ...post, status: "new_state", error: null, attempts: 1 }], drafts: [], connections: [] })[0]).toMatchObject({ result: "new_state", tone: "neutral" });
  });
});

describe("sync log: custodian and exchange files (B246)", () => {
  it("lists each stored file as In, Stored, with its movement count and a link to the Custodian tab, newest first", () => {
    const log = syncLog({ uploads: [], postings: [], drafts: [], connections: [], offchain: [
      { kind: "custodian", source: "Vault 1 (fictional)", importedAt: "2026-12-01T00:00:00.000Z", movements: 1, entityId: "E1" },
      { kind: "exchange", source: "Desk A (fictional)", importedAt: "2026-12-02T00:00:00.000Z", movements: 1200, entityId: "E1" },
    ] });
    expect(log.map((r) => [r.direction, r.system, r.what, r.result, r.tone, r.detail, r.href])).toEqual([
      ["In", "Exchange file", "Desk A (fictional)", "Stored", "ok", "1,200 movements", "/control/merchant/wallets?tab=custodian"],
      ["In", "Custodian file", "Vault 1 (fictional)", "Stored", "ok", "1 movement", "/control/merchant/wallets?tab=custodian"],
    ]);
  });
});

