/**
 * Platform plan E1: every control API handler (src/app/api/control/** /route.ts) goes through a guard that names the
 * caller (session, organisation, platform operator) before anything runs, and every handler that changes something
 * also checks the exact Origin and an Idempotency-Key. Roles are then checked by the service the handler calls
 * (src/server/authz.ts `can`). A handler that is guarded another way (an OAuth callback, a signed webhook) must be
 * listed in OTHER_GUARDS with the reason, so a new unguarded route fails this test.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = "src/app/api/control";
const routes = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = path.join(dir, n);
  return statSync(p).isDirectory() ? routes(p) : n === "route.ts" ? [p] : [];
});

/** Wrappers that resolve the caller AND (for writes) check Origin + Idempotency-Key; each is checked below. */
const READ_GUARDS = ["read", "tradeRead", "platformRead", "tenantFrom", "principalFrom", "sessionFrom"];
const WRITE_GUARDS = ["mutate", "mutateUpload", "mutateOwnSecurity", "tradeMutate", "tradeUpload"];
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Handlers guarded by something other than a session, each with why. Keys: "<route path> <METHOD>". */
const OTHER_GUARDS: Record<string, string> = {
  "demo/feedback POST": "demo build only (404 in every other build); demo-feedback-http.ts checks Origin and the session",
  "cron/chain-checks GET": "Vercel Cron only: Authorization must equal Bearer CRON_SECRET (constant-time compare, at least 16 characters; off without it); it then acts per member under row-level security (chain-checks.ts)",
  "demo/reset POST": "demo build only (404 in every other build); demo-reset-http.ts checks Origin and the session",
  "demo/switch POST": "demo build only (404 in every other build); demo-switch-http.ts checks Origin and the session",
  "invitations/accept POST": "no session yet: the one-time invitation token is the proof; publicMutate checks Origin",
  "merchant/ledger/callback GET": "the ledger's OAuth redirect: a single-use state bound to the member and their browser (ledger-connect.ts)",
  "org DELETE": "clears the organisation-selection cookie only (Origin and Idempotency-Key checked); reads and changes no data",
  "provider-webhooks/[connectionId] POST": "a provider's webhook: signature, timestamp and event id checked, rate limited per IP; a signal, never data",
  "verify POST": "public pack verifier: no session, nothing stored or logged; the answer depends only on the file",
};

/**
 * Known gaps, said plainly. platformMutate (the platform operator console, CLEARLINE_PLATFORM_CONSOLE=1 and the
 * platform_operators table) checks the exact Origin and the operator's session, but not an Idempotency-Key: its
 * clients do not send one and there is no organisation to store a replay against. A double click can send an
 * invitation twice. Listed so it is visible; the test fails if a gap is closed without removing it here.
 */
const KNOWN_GAPS: Record<string, string> = {
  "platform/invitations POST": "platformMutate: no Idempotency-Key",
  "platform/organizations POST": "platformMutate: no Idempotency-Key",
  "platform/organizations/reinvite POST": "platformMutate: no Idempotency-Key",
  "platform/sample-company POST": "platformMutate: no Idempotency-Key",
  "platform/sample-company/reset POST": "platformMutate: no Idempotency-Key",
  "platform/sample-company/step POST": "platformMutate: no Idempotency-Key",
  "platform/self-serve/[action] POST": "platformMutate: no Idempotency-Key",
};

interface Handler { file: string; method: string; body: string }
function handlers(file: string): Handler[] {
  const src = readFileSync(file, "utf8");
  const re = /export\s+(?:async\s+function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|HEAD)\b/g;
  const found = [...src.matchAll(re)];
  return found.map((m, i) => ({ file, method: m[1], body: src.slice(m.index!, found[i + 1]?.index ?? src.length) }));
}
const calls = (body: string, names: string[]) => names.some((n) => new RegExp(`\\b${n}\\(`).test(body));
const key = (h: Handler) => `${path.relative(ROOT, path.dirname(h.file)) || "."} ${h.method}`;

function verdict(h: Handler): string | null {
  if (OTHER_GUARDS[key(h)]) return null;
  if (KNOWN_GAPS[key(h)]) return calls(h.body, ["platformMutate"]) ? null : "listed as a known gap but no longer uses platformMutate";
  if (MUTATING.has(h.method)) {
    if (calls(h.body, WRITE_GUARDS)) return null;
    const manual = calls(h.body, ["sameOriginOrNull"]) && calls(h.body, ["idempotencyKeyFrom"]) && calls(h.body, ["sessionFrom", "tenantFrom", "principalFrom"]);
    return manual ? null : "a write without mutate()/Origin/Idempotency-Key/session";
  }
  return calls(h.body, [...READ_GUARDS, ...WRITE_GUARDS]) ? null : "a read without a session or organisation";
}

const all = routes(ROOT).flatMap(handlers);

describe("E1: every control API route is guarded", () => {
  it("finds the routes", () => {
    expect(all.length).toBeGreaterThan(100);
  });

  it("every handler resolves the caller; every write also checks Origin and Idempotency-Key", () => {
    const bad = all.map((h) => [key(h), verdict(h)]).filter(([, v]) => v);
    expect(bad).toEqual([]);
  });

  it("OTHER_GUARDS and KNOWN_GAPS name only handlers that exist; every platformMutate handler is a listed gap", () => {
    const keys = new Set(all.map(key));
    expect([...Object.keys(OTHER_GUARDS), ...Object.keys(KNOWN_GAPS)].filter((k) => !keys.has(k))).toEqual([]);
    expect(all.filter((h) => calls(h.body, ["platformMutate"])).map(key).sort()).toEqual(Object.keys(KNOWN_GAPS).sort());
  });

  it("the guards themselves check what they claim (Origin first, then session/organisation, Idempotency-Key, body)", () => {
    const http = readFileSync("src/server/control-http.ts", "utf8");
    const fn = (src: string, name: string) => src.slice(src.indexOf(`export async function ${name}(`), src.indexOf("\n}\n", src.indexOf(`export async function ${name}(`)));
    expect(fn(http, "read")).toMatch(/tenantFrom\(req\)/);
    for (const name of ["mutate", "mutateUpload", "mutateOwnSecurity"]) {
      const body = fn(http, name);
      expect(body, name).toMatch(/sameOriginOrNull\(req\)[\s\S]*(tenantFrom|sessionFrom)\(req\)[\s\S]*idempotencyKeyFrom\(req\)/);
    }
    const trade = readFileSync("src/server/trade-http.ts", "utf8");
    expect(trade).toMatch(/tradeRead = [^\n]*\bread\(req/);
    expect(trade).toMatch(/tradeMutate = [^\n]*\bmutate\(req/);
    expect(trade).toMatch(/tradeUpload = [^\n]*\bmutateUpload\(req/);
  });
});
