/**
 * feat/bvnk: a LOCAL stand-in for BVNK's ledger API (no external network), following BVNK's public docs: Hawk-signed
 * GET /ledger/v1/transactions?walletId=&filterMode=&page=&size= (+ the date range), answering a page envelope. It checks
 * the Hawk header against fictional credentials and filters records by their creation day. Every value is fictional;
 * the record shape is the [ASSUMPTION] documented in src/lib/clearline/provider-api/bvnk.ts.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { hawkVerify } from "@/lib/clearline/provider-api";
import { STANDIN_HOST } from "./standin";

export const BVNK_CREDS = { hawkId: "fictional-hawk-id-0001", hawkKey: "fictional-hawk-key-000000000001", webhookSecret: "fictional-bvnk-webhook-public-key-01" };
export const BVNK_WALLET = "fictional-wallet-1";

export interface BvnkStandIn {
  port: number; host: string;
  /** Raw JSON object text per record. */
  records: string[];
  requests: { path: string; hawkOk: boolean; query: Record<string, string> }[];
  close(): Promise<void>;
}

const dayOf = (rec: string) => String((JSON.parse(rec) as { dateCreated?: string }).dateCreated ?? "").slice(0, 10);

export async function startBvnkStandIn(records: string[]): Promise<BvnkStandIn> {
  const s: BvnkStandIn = { port: 0, host: "", records, requests: [], close: async () => undefined };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const signedUrl = `https://${STANDIN_HOST}:${s.port}${u.pathname}${u.search}`;
    const hawkOk = hawkVerify(BVNK_CREDS, req.method ?? "GET", signedUrl, req.headers.authorization, Math.floor(Date.now() / 1000));
    s.requests.push({ path: `${u.pathname}${u.search}`, hawkOk, query: Object.fromEntries(u.searchParams) });
    if (!hawkOk) { res.writeHead(401, { "content-type": "application/json" }); res.end('{"code":"UNAUTHORIZED"}'); return; }
    if (u.pathname !== "/ledger/v1/transactions" || u.searchParams.get("walletId") !== BVNK_WALLET) { res.writeHead(404); res.end(); return; }
    const from = u.searchParams.get("startDate") ?? "0000-00-00", to = u.searchParams.get("endDate") ?? "9999-99-99";
    const inRange = s.records.filter((r) => dayOf(r) >= from && dayOf(r) <= to);
    const page = Number(u.searchParams.get("page") ?? "0"), size = Math.min(Number(u.searchParams.get("size") ?? "20"), 100);
    const items = inRange.slice(page * size, (page + 1) * size);
    const totalPages = Math.max(1, Math.ceil(inRange.length / size));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(`{"content":[${items.join(",")}],"pageable":{"pageNumber":${page},"pageSize":${size}},"last":${page + 1 >= totalPages},"totalPages":${totalPages},"totalElements":${inRange.length},"first":${page === 0},"size":${size},"number":${page},"numberOfElements":${items.length},"empty":${items.length === 0}}`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  s.port = (server.address() as AddressInfo).port;
  s.host = `${STANDIN_HOST}:${s.port}`;
  s.close = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return s;
}

/** One BVNK pay-in transaction (the assumed payment-object shape), exact amounts as JSON strings. */
export function bvnkRecord(o: {
  uuid: string; reference: string; status: string; fiat: string; invoice: string; credited: string; quoted: string; received: string; rate: string; fee: string;
  address: string; protocol?: string; symbol?: string; hash?: string; created: string; expires: string; paidAt?: string;
}): string {
  return JSON.stringify({
    uuid: o.uuid, reference: o.reference, type: "IN", status: o.status, walletId: BVNK_WALLET,
    dateCreated: o.created, expiryDate: o.expires,
    displayCurrency: { currency: o.fiat, amount: o.invoice, actual: o.credited },
    paidCurrency: { currency: o.symbol ?? "USDT", amount: o.quoted, actual: o.received },
    feeCurrency: { currency: o.fiat, amount: o.fee, actual: o.fee },
    exchangeRate: { base: o.symbol ?? "USDT", counter: o.fiat, rate: o.rate },
    address: { address: o.address, protocol: o.protocol ?? "TRX" },
    transactions: o.hash ? [{ hash: o.hash, dateConfirmed: o.paidAt, amount: o.received }] : [],
  });
}
