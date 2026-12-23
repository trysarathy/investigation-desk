/**
 * v4 M5 part 4 (mockup 07-developers): the webhooks Clearline sends, without I/O or a clock. The signature is the same
 * `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">` the incoming side already checks (provider-api/webhook.ts).
 *
 * The body carries ids and a status, never an amount, an address, a name or a note: the receiver reads the record from
 * /v1 with its own key and scopes, so a wrong or leaked endpoint learns nothing about the money.
 */
import { signWebhook } from "../provider-api/webhook";
import { isPrivateAddress } from "@/lib/net/safe-fetch";
import { isIP } from "node:net";

export const WEBHOOK_SIGNATURE_HEADER = "Clearline-Signature";
export const WEBHOOK_EVENTS = ["payment.matched", "exception.created", "sync.completed"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
/** The outcome of a write into the accounting system that `sync.completed` reports (B125). */
export const SYNC_OUTCOMES = ["posted", "partly_posted", "failed", "refused", "reversed", "drafted"] as const;
/** Every `data.status` each event is sent with, as the code that queues it sets it (merchant.ts, allocations.ts, ledger-*.ts). */
export const WEBHOOK_STATUSES: Record<WebhookEvent, readonly string[]> = {
  "payment.matched": ["matched", "matched_with_difference", "approved_allocation"],
  "exception.created": ["open"],
  "sync.completed": SYNC_OUTCOMES,
};

/** Seconds to wait after each failed attempt: 1 min, 5 min, 30 min, 2 h, 6 h, 15 h. Seven attempts in just under 24 hours. */
export const RETRY_AFTER_SECONDS = [60, 300, 1_800, 7_200, 21_600, 54_000] as const;
/** When to try again after attempt number `attempt` (1 = the first) failed; null when it was the last. */
export function nextAttemptAt(attempt: number, failedAt: Date): Date | null {
  if (!Number.isInteger(attempt) || attempt < 1) throw new RangeError("attempt starts at 1");
  const wait = RETRY_AFTER_SECONDS[attempt - 1];
  return wait === undefined ? null : new Date(failedAt.getTime() + wait * 1000);
}
/** Only a 2xx answer is a delivery. A redirect is a failure: the endpoint must be the real address. */
export const delivered = (status: number | null): boolean => status !== null && status >= 200 && status < 300;

export type EndpointRefusal = "not_a_url" | "not_https" | "credentials" | "port" | "private_host" | "too_long";
export const ENDPOINT_REFUSAL: Record<EndpointRefusal, string> = {
  not_a_url: "Enter a full address, for example https://ops.example.com/hooks/clearline.",
  not_https: "The address must start with https://.",
  credentials: "Leave the user name and password out of the address. Check the signature instead.",
  port: "Use the standard https port (443).",
  private_host: "The address must be reachable on the public internet.",
  too_long: "The address is too long (500 characters at most).",
};
/**
 * The first check of a customer's endpoint, on what they typed. It is not enough alone: the sender must also resolve the
 * name, refuse any private address, and connect to the address it checked (the host is the customer's choice, so the
 * check-then-connect gap noted in safe-fetch.ts must be closed for webhooks by pinning the connection).
 */
export function checkEndpoint(raw: string): { ok: true; url: string } | { ok: false; reason: EndpointRefusal } {
  const s = raw.trim(), no = (reason: EndpointRefusal) => ({ ok: false as const, reason });
  if (s.length > 500) return no("too_long");
  let u: URL;
  try { u = new URL(s); } catch { return no("not_a_url"); }
  if (u.protocol !== "https:") return no("not_https");
  if (u.username || u.password) return no("credentials");
  if (u.port) return no("port");
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIP(host) ? isPrivateAddress(host) : !host.includes(".") || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|arpa)$/.test(host)) return no("private_host");
  u.hash = "";
  return { ok: true, url: u.toString() };
}

export interface WebhookBody { id: string; type: WebhookEvent; created_at: string; data: { id: string; entity_id: string | null; status: string; url: string | null } }
export const WEBHOOK_RESOURCE: Record<WebhookEvent, string | null> = { "payment.matched": "/api/control/v1/matches", "exception.created": "/api/control/v1/exceptions", "sync.completed": null };
export function webhookBody(e: { id: string; type: WebhookEvent; at: Date; recordId: string; entityId: string | null; status: string }): WebhookBody {
  return { id: e.id, type: e.type, created_at: e.at.toISOString(), data: { id: e.recordId, entity_id: e.entityId, status: e.status, url: WEBHOOK_RESOURCE[e.type] } };
}
/** The exact bytes to send and their signature. Sign again on every attempt: the time is part of what is signed. */
export function signedDelivery(body: WebhookBody, secret: string, unixSeconds: number): { raw: string; signature: string } {
  if (secret.length < 32) throw new Error("webhook secret too short");
  const raw = JSON.stringify(body);
  return { raw, signature: signWebhook(secret, raw, unixSeconds) };
}
