/**
 * Hawk request signing (Hawk 1.x "header" scheme), as BVNK's API requires. Pure apart from the default nonce source.
 *
 * BVNK (https://docs.bvnk.com/bvnk/api-explorer/api-overview/authentication/, read 2026-12-07):
 *  - credentials are a "Hawk Auth ID" and a "Hawk Auth Key"; the MAC is HMAC-SHA256, base64;
 *  - the normalised string is `hawk.1.header\n<ts>\n<nonce>\n<METHOD>\n<path?query>\n<host>\n<port>\n<hash>\n<ext>\n`;
 *  - payload hashing is "not activated for the BVNK API": hash and ext are empty;
 *  - header: `Hawk id="<id>", ts="<ts>", nonce="<nonce>", mac="<mac>"`.
 * The key never leaves this function except as the MAC.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface HawkCredentials { hawkId: string; hawkKey: string }

const NONCE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function hawkNonce(len = 8): string {
  const b = randomBytes(len);
  return Array.from(b, (x) => NONCE_CHARS[x % NONCE_CHARS.length]).join("");
}

/** The exact string the MAC covers (exported for tests). */
export function hawkNormalised(p: { ts: number; nonce: string; method: string; url: string }): string {
  const u = new URL(p.url);
  const port = u.port || (u.protocol === "https:" ? "443" : "80");
  return `hawk.1.header\n${p.ts}\n${p.nonce}\n${p.method.toUpperCase()}\n${u.pathname}${u.search}\n${u.hostname.toLowerCase()}\n${port}\n\n\n`;
}

export function hawkMac(key: string, normalised: string): string {
  return createHmac("sha256", key).update(normalised, "utf8").digest("base64");
}

/** The Authorization header value for one request. */
export function hawkHeader(c: HawkCredentials, method: string, url: string, opts: { ts?: number; nonce?: string } = {}): string {
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const nonce = opts.nonce ?? hawkNonce();
  const mac = hawkMac(c.hawkKey, hawkNormalised({ ts, nonce, method, url }));
  return `Hawk id="${c.hawkId}", ts="${ts}", nonce="${nonce}", mac="${mac}"`;
}

/** Server side (the test stand-in): check a header against the credentials, within a clock window. */
export function hawkVerify(c: HawkCredentials, method: string, url: string, header: string | undefined, nowSeconds: number, windowSeconds = 60): boolean {
  if (!header) return false;
  const m = /^Hawk id="([^"]*)", ts="(\d{1,12})", nonce="([A-Za-z0-9]{1,64})", mac="([A-Za-z0-9+/=]{1,128})"$/.exec(header);
  if (!m || m[1] !== c.hawkId) return false;
  const ts = Number(m[2]);
  if (Math.abs(nowSeconds - ts) > windowSeconds) return false;
  const a = Buffer.from(hawkMac(c.hawkKey, hawkNormalised({ ts, nonce: m[3], method, url }))), b = Buffer.from(m[4]);
  return a.length === b.length && timingSafeEqual(a, b);
}
