/**
 * feat/bvnk: the BVNK connector's pure parts: Hawk signing, webhook signature verification, the pull configuration with
 * a date range (against the local stand-in), and the starting mapping applied to fixture records. Fictional values only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { PullConfig, PullError, bvnk, hawkHeader, hawkNormalised, hawkVerify, pullRecords, recordsFile } from "@/lib/clearline/provider-api";
import { applyMapping } from "@/lib/clearline/mapping";
import { readTabular } from "@/lib/clearline/ingest";
import { standinGet } from "./standin";
import { BVNK_CREDS, BVNK_WALLET, bvnkRecord, startBvnkStandIn, type BvnkStandIn } from "./bvnk-standin";

const sleepless = { get: standinGet, sleep: async () => undefined, random: () => 0.5 };
const rec = (o: Partial<Parameters<typeof bvnkRecord>[0]> = {}) => bvnkRecord({
  uuid: "11111111-2222-4333-8444-555555555555", reference: "INV-9001", status: "COMPLETE", fiat: "EUR", invoice: "100.00", credited: "99.50", quoted: "108.7", received: "108.7",
  rate: "0.92", fee: "0.50", address: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8", hash: "a".repeat(64), created: "2026-11-20T10:00:00Z", expires: "2026-11-20T10:30:00Z", paidAt: "2026-11-20T10:05:00Z", ...o,
});

describe("Hawk (BVNK API auth)", () => {
  it("builds the documented normalised string and a header that verifies", () => {
    const url = "https://api.sandbox.bvnk.com/ledger/v1/transactions?walletId=w1&page=0";
    expect(hawkNormalised({ ts: 1700000000, nonce: "abc123", method: "get", url }))
      .toBe("hawk.1.header\n1700000000\nabc123\nGET\n/ledger/v1/transactions?walletId=w1&page=0\napi.sandbox.bvnk.com\n443\n\n\n");
    const h = hawkHeader(BVNK_CREDS, "GET", url, { ts: 1700000000, nonce: "abc123" });
    const mac = createHmac("sha256", BVNK_CREDS.hawkKey).update(hawkNormalised({ ts: 1700000000, nonce: "abc123", method: "GET", url })).digest("base64");
    expect(h).toBe(`Hawk id="${BVNK_CREDS.hawkId}", ts="1700000000", nonce="abc123", mac="${mac}"`);
    expect(hawkVerify(BVNK_CREDS, "GET", url, h, 1700000010)).toBe(true);
    expect(hawkVerify(BVNK_CREDS, "GET", url, h, 1700000500)).toBe(false); // stale
    expect(hawkVerify({ ...BVNK_CREDS, hawkKey: "other-key-000000" }, "GET", url, h, 1700000010)).toBe(false);
    expect(hawkVerify(BVNK_CREDS, "GET", `${url}&size=100`, h, 1700000010)).toBe(false); // the query is signed
  });
});

describe("webhook signature (x-signature: base64 HMAC-SHA256 of the raw body)", () => {
  const secret = BVNK_CREDS.webhookSecret;
  const body = JSON.stringify({ event: "bvnk:payment:status-change", eventId: "evt-unit-1", timestamp: "2026-11-20T10:05:00Z", data: JSON.parse(rec()) });
  const bytes = new TextEncoder().encode(body);
  const now = new Date("2026-11-20T10:06:00Z");
  it("rejects unsigned, malformed and wrongly signed deliveries", () => {
    expect(bvnk.verifyBvnkWebhook({ secret, body: bytes, signature: null, now })).toEqual({ ok: false, reason: "malformed_signature" });
    expect(bvnk.verifyBvnkWebhook({ secret, body: bytes, signature: "", now })).toEqual({ ok: false, reason: "malformed_signature" });
    expect(bvnk.verifyBvnkWebhook({ secret, body: bytes, signature: "sha256=abc", now })).toEqual({ ok: false, reason: "malformed_signature" });
    expect(bvnk.verifyBvnkWebhook({ secret, body: bytes, signature: bvnk.signBvnkWebhook("another-secret-000", body), now })).toEqual({ ok: false, reason: "bad_signature" });
    expect(bvnk.verifyBvnkWebhook({ secret, body: new TextEncoder().encode(body.replace("100.00", "900.00")), signature: bvnk.signBvnkWebhook(secret, body), now })).toEqual({ ok: false, reason: "bad_signature" });
    expect(bvnk.verifyBvnkWebhook({ secret: null, body: bytes, signature: bvnk.signBvnkWebhook(secret, body), now })).toEqual({ ok: false, reason: "secret_unavailable" });
    const noId = JSON.stringify({ event: "x", data: {} });
    expect(bvnk.verifyBvnkWebhook({ secret, body: new TextEncoder().encode(noId), signature: bvnk.signBvnkWebhook(secret, noId), now })).toEqual({ ok: false, reason: "no_event_id" });
  });
  it("accepts a correct signature and returns the transaction as a record", () => {
    const v = bvnk.verifyBvnkWebhook({ secret, body: bytes, signature: bvnk.signBvnkWebhook(secret, body), now });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.eventId).toBe("evt-unit-1");
      expect(v.event).toBe("bvnk:payment:status-change");
      expect(bvnk.bvnkRecordId(v.record!)).toBe("11111111-2222-4333-8444-555555555555");
    }
  });
});

describe("pull with a date range (local stand-in)", () => {
  let st: BvnkStandIn;
  beforeAll(async () => {
    st = await startBvnkStandIn([
      ...Array.from({ length: 150 }, (_, i) => rec({ uuid: `in-range-${i}`, reference: `INV-${i}`, created: "2026-11-20T10:00:00Z" })),
      rec({ uuid: "before", created: "2026-11-19T23:59:59Z" }), rec({ uuid: "after", created: "2026-11-22T00:00:00Z" }),
    ]);
  });
  afterAll(async () => { await st.close(); });

  it("the configuration is a valid, https-only, allowlisted pull config", () => {
    const c = PullConfig.parse(bvnk.bvnkPullConfig({ environment: "sandbox", walletId: BVNK_WALLET }));
    expect(c).toMatchObject({ baseUrl: "https://api.sandbox.bvnk.com", allowedHosts: ["api.sandbox.bvnk.com"], path: "/ledger/v1/transactions", recordsPath: "content", pageSize: 100 });
  });

  it("sends the range and Hawk header, pages from 0, and returns only records in range", async () => {
    const config = PullConfig.parse(bvnk.bvnkPullConfig({ environment: "sandbox", walletId: BVNK_WALLET }, st.host));
    const r = await pullRecords(config, BVNK_CREDS, null, sleepless, { from: "2026-11-20", to: "2026-11-21" });
    expect(r.records).toHaveLength(150);
    expect(r.pages).toBe(2);
    expect(st.requests.map((q) => [q.query.page, q.query.startDate, q.query.endDate, q.hawkOk])).toEqual([["0", "2026-11-20", "2026-11-21", true], ["1", "2026-11-20", "2026-11-21", true]]);
  });

  it("refuses a reversed range and reports wrong credentials as unauthorised", async () => {
    const config = PullConfig.parse(bvnk.bvnkPullConfig({ environment: "sandbox", walletId: BVNK_WALLET }, st.host));
    await expect(pullRecords(config, BVNK_CREDS, null, sleepless, { from: "2026-11-22", to: "2026-11-20" })).rejects.toBeInstanceOf(PullError);
    await expect(pullRecords(config, { ...BVNK_CREDS, hawkKey: "wrong-key-00000000" }, null, sleepless, { from: "2026-11-20", to: "2026-11-20" })).rejects.toMatchObject({ code: "unauthorised" });
    await expect(pullRecords(config, "a-bearer-key", null, sleepless, { from: "2026-11-20", to: "2026-11-20" })).rejects.toBeInstanceOf(PullError);
  });
});

describe("mapping BVNK transactions to the provider-export fields a CSV upload maps to", () => {
  const map = async (records: string[]) => {
    const prepared = records.map((r) => bvnk.bvnkPrepareRecord(JSON.parse(r)));
    const table = await readTabular(recordsFile(prepared as never), { fileName: "pull.json" });
    return applyMapping(table, bvnk.BVNK_MAPPING);
  };
  it("maps a completed payment (ID, amounts, currency, fee, status, timestamps, reference, tx hash)", async () => {
    const r = await map([rec()]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const row = r.rows[0];
    expect(row.errors).toEqual([]);
    expect(row.values).toMatchObject({
      order_id: "INV-9001", payment_id: "11111111-2222-4333-8444-555555555555", currency: "EUR", status: "paid", network: "tron",
      invoice_amount: 10000n, credited_fiat: 9950n, fee: 50n, tx_hash: "a".repeat(64), deposit_address: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8",
    });
    expect(String(row.values.created_at)).toContain("2026-11-20T10:00:00");
    expect(String(row.values.paid_at)).toContain("2026-11-20T10:05:00");
  });
  it("maps statuses and keeps a pending payment with no on-chain transaction; EXPIRED is rejected, never guessed", async () => {
    const r = await map([rec({ uuid: "u-under", status: "UNDERPAID" }), rec({ uuid: "u-pend", status: "PENDING", hash: undefined, received: "0", credited: "0" }), rec({ uuid: "u-exp", status: "EXPIRED" })]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((x) => [x.values.payment_id, x.values.status ?? null, x.status])).toEqual([
      ["u-under", "underpaid", expect.stringMatching(/accepted|warning/)],
      ["u-pend", "pending", expect.stringMatching(/accepted|warning/)],
      ["u-exp", null, "rejected"],
    ]);
    expect(r.rows[1].values.tx_hash ?? "").toBe("");
  });
});
