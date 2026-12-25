import { describe, expect, it } from "vitest";
import { apiKeysCsvRows, webhookEndpointsCsvRows } from "../src/lib/clearline/exports/developers-csv";

// B192: Developers > API keys and Webhook endpoints "Export CSV": the screen's rows and words; never a key, a fingerprint,
// a secret or an endpoint's full address.
describe("Developers CSV rows (B192)", () => {
  it("API keys: masked key only, the screen's status words, empty when never used", () => {
    const rows = apiKeysCsvRows([{ name: "ERP reader", prefix: "cl_live_ab12", last4: "9f3c", scopes: ["transfers:read", "matches:read"], status: "stopping",
      createdAt: "2026-12-01T09:00:00.000Z", createdBy: "Fictional Admin", lastUsedAt: null, expiresAt: "2026-12-26T09:00:00.000Z" }]);
    expect(rows[0]).toEqual(["name", "key", "scopes", "status", "created_utc", "created_by", "last_used_utc", "expires_utc"]);
    expect(rows[1]).toEqual(["ERP reader", "cl_live_ab12••••••••••••9f3c", "transfers:read matches:read", "Replaced, stopping", "2026-12-01T09:00:00.000Z", "Fictional Admin", "", "2026-12-26T09:00:00.000Z"]);
  });
  it("webhook endpoints: short address plus id, never the full one; success never rounded up", () => {
    const rows = webhookEndpointsCsvRows([
      { id: "e1", url: "https://ops.kestrelbay.example/hooks/clearline?token=fictional-secret", events: ["payment.matched", "exception.created"], createdAt: "2026-12-02T00:00:00.000Z", createdBy: "Fictional Admin", tries24h: 1000, ok24h: 999 },
      { id: "e2", url: "https://erp.example.com/in", events: ["sync.completed"], createdAt: "2026-12-03T00:00:00.000Z", createdBy: "Fictional Admin", tries24h: 0, ok24h: 0 },
    ]);
    expect(rows[0]).toEqual(["endpoint", "endpoint_id", "events", "created_utc", "created_by", "tries_24h", "answered_2xx_24h", "success_24h"]);
    expect(rows[1]).toEqual(["ops…/clearline", "e1", "payment.matched exception.created", "2026-12-02T00:00:00.000Z", "Fictional Admin", "1000", "999", "99.9%"]);
    expect(rows[2].at(-1)).toBe("Nothing sent");
    expect(rows.flat().join(" ")).not.toMatch(/kestrelbay|token|fictional-secret|erp\.example/);
  });
});
