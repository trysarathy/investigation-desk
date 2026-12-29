/**
 * v4 M4 (mockup 07-developers-dark, B286): what the Developers page shows a Viewer of the sample company, which is how
 * every public-demo visitor sees it. A Viewer cannot manage keys, so without this the demo's Developers page was one
 * sentence where the approved design shows the API keys, the webhook endpoints and the recent deliveries.
 *
 * These rows are fixed example values of the fictional sample company and are never stored: no key with this prefix
 * exists in any database (so none can sign in to /v1), no endpoint is registered (so nothing is ever sent to these
 * addresses, which are on the reserved `.example` domain, RFC 2606), and the page offers no button that changes them.
 * Times are counted back from `now` (the page passes the sample's "Data as of", so they agree with the top bar).
 */
export interface SampleApiKey { id: string; name: string; prefix: string; last4: string; scopes: string[]; createdAt: string; createdBy: string; expiresAt: string; lastUsedAt: string | null }
export interface SampleEndpoint { id: string; url: string; events: string[]; tries24h: number; ok24h: number }
export interface SampleTry { id: string; at: string; event: string; url: string; status: number | null; error: string | null; ms: number; attempt: number; nextAt: string | null }
export interface SampleRequest { id: number; at: string; keyName: string; key: string; method: string; path: string; status: number; durationMs: number }
export interface SampleDevelopers { keys: SampleApiKey[]; endpoints: SampleEndpoint[]; tries: SampleTry[]; requests: SampleRequest[] }

const MIN = 60_000, DAY = 86_400_000;
const OPS = "https://ops.kestrelbay.example/hooks/clearline", ERP = "https://erp-bridge.kestrelbay.example/cl";
const BY = "Sample admin (fictional)";

export function sampleDevelopers(now: number): SampleDevelopers {
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();
  const ahead = (ms: number) => new Date(now + ms).toISOString();
  return {
    // test keys only: the sample company is not live data (apiKeyMode), so its keys would start cl_test_
    keys: [
      { id: "sample-key-1", name: "Data warehouse sync", prefix: "cl_test_4f2a", last4: "9c1e", scopes: ["transfers:read", "matches:read"], createdAt: at(47 * DAY), createdBy: BY, expiresAt: ahead(133 * DAY), lastUsedAt: at(14 * MIN) },
      { id: "sample-key-2", name: "Ops dashboard", prefix: "cl_test_81bd", last4: "03fa", scopes: ["exceptions:read", "invoices:read"], createdAt: at(56 * DAY), createdBy: BY, expiresAt: ahead(34 * DAY), lastUsedAt: at(DAY + 3 * 60 * MIN) },
      { id: "sample-key-3", name: "Sandbox testing", prefix: "cl_test_9e07", last4: "b2d4", scopes: ["wallets:read"], createdAt: at(62 * DAY), createdBy: BY, expiresAt: ahead(303 * DAY), lastUsedAt: null },
    ],
    endpoints: [
      { id: "sample-hook-1", url: OPS, events: ["payment.matched", "exception.created"], tries24h: 250, ok24h: 249 },
      { id: "sample-hook-2", url: ERP, events: ["sync.completed"], tries24h: 24, ok24h: 24 },
    ],
    // newest first, as the server reads the retry log; one 503 tried again a minute later
    tries: [
      { id: "sample-try-5", at: at(4 * MIN), event: "exception.created", url: OPS, status: 200, error: null, ms: 84, attempt: 1, nextAt: null },
      { id: "sample-try-4", at: at(20 * MIN), event: "payment.matched", url: OPS, status: 200, error: null, ms: 91, attempt: 1, nextAt: null },
      { id: "sample-try-3", at: at(36 * MIN), event: "payment.matched", url: OPS, status: 200, error: null, ms: 77, attempt: 2, nextAt: null },
      { id: "sample-try-2", at: at(37 * MIN), event: "payment.matched", url: OPS, status: 503, error: null, ms: 140, attempt: 1, nextAt: null },
      { id: "sample-try-1", at: at(48 * MIN), event: "sync.completed", url: ERP, status: 200, error: null, ms: 120, attempt: 1, nextAt: null },
    ],
    // the Logs tab: requests made with the keys above, newest first, shown as the server shows them (prefix…last4);
    // one refused because the key lacks the scope (B286)
    requests: [
      { id: 6, at: at(14 * MIN), keyName: "Data warehouse sync", key: "cl_test_4f2a…9c1e", method: "GET", path: "/api/control/v1/transfers", status: 200, durationMs: 62 },
      { id: 5, at: at(14 * MIN + 2_000), keyName: "Data warehouse sync", key: "cl_test_4f2a…9c1e", method: "GET", path: "/api/control/v1/matches", status: 200, durationMs: 88 },
      { id: 4, at: at(74 * MIN), keyName: "Data warehouse sync", key: "cl_test_4f2a…9c1e", method: "GET", path: "/api/control/v1/transfers", status: 200, durationMs: 57 },
      { id: 3, at: at(DAY + 3 * 60 * MIN), keyName: "Ops dashboard", key: "cl_test_81bd…03fa", method: "GET", path: "/api/control/v1/exceptions", status: 200, durationMs: 71 },
      { id: 2, at: at(DAY + 3 * 60 * MIN + 1_000), keyName: "Ops dashboard", key: "cl_test_81bd…03fa", method: "GET", path: "/api/control/v1/wallets", status: 403, durationMs: 9 },
      { id: 1, at: at(DAY + 3 * 60 * MIN + 4_000), keyName: "Ops dashboard", key: "cl_test_81bd…03fa", method: "GET", path: "/api/control/v1/invoices", status: 200, durationMs: 66 },
    ],
  };
}
