import "server-only";
import list from "./disposable-domains.json";

/**
 * v1/self-serve part A: disposable (throw-away) e-mail domains, refused by self sign-up. The list is committed in the
 * repository (./disposable-domains.json, from the CC0-1.0 list at github.com/disposable-email-domains; its source,
 * download date and SHA-256 are in the file) and refreshed with `npm run signup:refresh-disposable`. A sub-domain of a
 * listed domain is refused too (x.mailinator.com). Nothing is looked up over the network.
 */
const DOMAINS: ReadonlySet<string> = new Set((list as { domains: string[] }).domains);

export const DISPOSABLE_LIST = { source: (list as { source: string }).source, fetchedAt: (list as { fetchedAt: string }).fetchedAt, count: DOMAINS.size };

export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const labels = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "").split(".");
  for (let i = 0; i < labels.length - 1; i++) if (DOMAINS.has(labels.slice(i).join("."))) return true;
  return false;
}
