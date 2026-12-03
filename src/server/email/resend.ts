import { createHash } from "node:crypto";
import { safeFetcher } from "@/lib/net/safe-fetch";
import { validMessage, type EmailMessage, type EmailSender } from "./sender";

/**
 * v1/email-access: the Resend sender (https://resend.com). Selected in ./index.ts when RESEND_API_KEY is set; the
 * local outbox (CLEARLINE_EMAIL_SENDER=outbox) still wins when both are set, so local runs and tests never send.
 *
 * One POST https://api.resend.com/emails per message, with:
 *   - Authorization: Bearer RESEND_API_KEY (the key is never logged and never part of an error message);
 *   - from CLEARLINE_EMAIL_FROM (default "Clearline <no-reply@clearlineconnect.org>");
 *   - an Idempotency-Key derived from the message (a retry of the same message is not sent twice by Resend);
 *   - a timeout (8 s by default).
 * Nothing about the message (recipient, subject, body: it may hold a one-time link or code) is ever logged; a refusal
 * throws an error naming only the HTTP status. `fetch` is injectable so tests never reach Resend.
 */
export const RESEND_ENDPOINT = "https://api.resend.com/emails";
export const DEFAULT_EMAIL_FROM = "Clearline <no-reply@clearlineconnect.org>";
const FROM_RE = /^(?:[^<>\r\n"]{1,100} <[^\s@<>,;]+@[^\s@<>,;]+>|[^\s@<>,;]+@[^\s@<>,;]+)$/;

export class ResendRefused extends Error {
  constructor(readonly status: number | null) { super(status === null ? "clearline-email: Resend could not be reached" : `clearline-email: Resend refused the message (HTTP ${status})`); }
}

export interface ResendOptions {
  apiKey: string;
  from?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** A stable key per message: the same message retried is one email; a different message is a different key. */
export function idempotencyKey(m: EmailMessage): string {
  return `clearline-${createHash("sha256").update(JSON.stringify([m.kind ?? "", m.to, m.subject, m.text, m.html ?? ""])).digest("hex").slice(0, 48)}`;
}

export function resendSender(o: ResendOptions): EmailSender {
  const key = o.apiKey.trim();
  if (!key) throw new Error("clearline-email: RESEND_API_KEY is empty");
  const from = (o.from ?? DEFAULT_EMAIL_FROM).trim();
  if (!FROM_RE.test(from)) throw new Error("clearline-email: CLEARLINE_EMAIL_FROM is not a valid sender (\"Name <address>\" or an address)");
  // the SSRF-safe client (src/lib/net/safe-fetch.ts): exactly api.resend.com over https, no redirects
  const doFetch = o.fetch ?? safeFetcher({ name: "resend", hosts: ["api.resend.com"] });
  const timeoutMs = o.timeoutMs ?? 8_000;
  return {
    async send(m) {
      if (!validMessage(m)) throw new Error("clearline-email: message refused (recipient, subject, size or kind)");
      const body: Record<string, unknown> = { from, to: [m.to], subject: m.subject, text: m.text };
      if (m.html !== undefined) body.html = m.html;
      if (m.kind) body.tags = [{ name: "kind", value: m.kind }];
      let res: Response;
      try {
        res = await doFetch(RESEND_ENDPOINT, {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "idempotency-key": idempotencyKey(m) },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        });
      } catch {
        throw new ResendRefused(null); // the cause may carry request details: not passed on
      }
      if (res.status < 200 || res.status > 299) {
        await res.body?.cancel().catch(() => undefined); // Resend's answer may echo the message: not read, not logged
        throw new ResendRefused(res.status);
      }
      await res.body?.cancel().catch(() => undefined);
    },
  };
}

/** The sender from the environment, or null when RESEND_API_KEY is not set. */
export function resendFromEnv(env: Record<string, string | undefined> = process.env, f?: typeof fetch): EmailSender | null {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return null;
  return resendSender({ apiKey: key, from: env.CLEARLINE_EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM, fetch: f });
}
