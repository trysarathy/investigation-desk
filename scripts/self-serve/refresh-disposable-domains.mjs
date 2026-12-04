#!/usr/bin/env node
/**
 * v1/self-serve part A: refresh the committed list of DISPOSABLE e-mail domains that self sign-up refuses
 * (src/server/self-signup/disposable-domains.json). Source: the community-maintained, CC0-1.0 list
 * github.com/disposable-email-domains/disposable-email-domains (file disposable_email_blocklist.conf, branch main).
 *
 *   npm run signup:refresh-disposable            fetch, validate, write the JSON (source, licence, date, SHA-256, count)
 *   npm run signup:refresh-disposable -- --file <path>   the same from a file downloaded by hand (no network)
 *
 * Review the diff before committing it: the list only ever refuses sign-ups, it never lets anyone in.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/server/self-signup/disposable-domains.json");
// Never refuse the big mailbox providers, whatever an upstream mistake says.
const NEVER = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "zoho.com"]);

const args = process.argv.slice(2);
const fileArg = args.indexOf("--file");
let text;
if (fileArg >= 0) text = readFileSync(args[fileArg + 1], "utf8");
else {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  text = await res.text();
}
const domains = [...new Set(text.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith("#")))];
const bad = domains.filter((d) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(d) || d.length > 253);
if (bad.length) throw new Error(`not domain names: ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? " …" : ""}`);
if (domains.length < 1000) throw new Error(`only ${domains.length} domains: refusing to replace the list with something this short`);
const kept = domains.filter((d) => !NEVER.has(d)).sort();
const out = {
  source: "https://github.com/disposable-email-domains/disposable-email-domains (disposable_email_blocklist.conf, branch main)",
  licence: "CC0-1.0",
  fetchedAt: new Date().toISOString().slice(0, 10),
  sha256: createHash("sha256").update(text).digest("hex"),
  count: kept.length,
  refresh: "npm run signup:refresh-disposable",
  domains: kept,
};
writeFileSync(OUT, `${JSON.stringify(out, null, 0).replace(/,"domains":\[/, ',\n"domains":[\n').replace(/","/g, '",\n"').replace(/\]\}$/, "\n]}")}\n`);
console.log(`wrote ${kept.length} domains to ${path.relative(process.cwd(), OUT)}`);
