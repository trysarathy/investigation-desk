import { describe, expect, it } from "vitest";
import { apiEndpoints, scopeOf, typeText, WEBHOOK_DOC, webhookEventDocs } from "@/lib/clearline/api-v1/docs";
import { OPENAPI_V1 } from "@/lib/clearline/api-v1/openapi";

describe("API docs are built only from the OpenAPI description", () => {
  const eps = apiEndpoints();
  it("lists every path once, and nothing else", () => {
    expect(eps.map((e) => e.path)).toEqual(Object.keys(OPENAPI_V1.paths));
    expect(eps.map((e) => e.url)).toEqual(["/api/control/v1/transfers", "/api/control/v1/transfers/{id}", "/api/control/v1/matches", "/api/control/v1/matches/{id}", "/api/control/v1/exceptions", "/api/control/v1/exceptions/{id}", "/api/control/v1/invoices", "/api/control/v1/invoices/{id}", "/api/control/v1/wallets", "/api/control/v1/wallets/{id}"]);
  });
  it("gives each endpoint its scope and every field of its record", () => {
    expect(eps.map((e) => e.scope)).toEqual(["transfers:read", "transfers:read", "matches:read", "matches:read", "exceptions:read", "exceptions:read", "invoices:read", "invoices:read", "wallets:read", "wallets:read"]);
    for (const e of eps) {
      const schema = (OPENAPI_V1.components.schemas as Record<string, { properties: object }>)[e.item!];
      expect(e.fields.map((f) => f.name)).toEqual(Object.keys(schema.properties));
      expect(e.errors.map((x) => x.status)).toEqual(e.path.includes("{") ? ["400", "401", "403", "404", "429"] : ["400", "401", "403", "429"]);
    }
  });
  it("describes parameters and types in plain words", () => {
    const limit = eps[0].params.find((p) => p.name === "limit")!;
    expect(limit.type).toBe("integer, 1 to 200, default 50");
    expect(eps.find((e) => e.id === "listMatches")!.params.find((p) => p.name === "status")!.type).toBe("one of: matched, matched_with_difference, suggested_for_review, exception");
    expect(typeText({ type: ["string", "null"], format: "date-time" })).toBe("string (date and time, UTC), or null");
    expect(typeText({ type: "array", items: { type: "string" } })).toBe("list of string");
  });
  it("never shows a real key in an example", () => {
    for (const e of eps) expect(e.curl).toMatch(/Bearer cl_live_…"/);
    // B179: one exception by its id shows where the id goes, and no paging
    expect(eps.find((e) => e.id === "getException")!.curl).toMatch(/\/v1\/exceptions\/<id>"$/);
    expect(eps.find((e) => e.id === "getMatch")!.curl).toMatch(/\/v1\/matches\/<id>"$/); // B180
    expect(eps.find((e) => e.id === "getInvoice")!.curl).toMatch(/\/v1\/invoices\/<id>"$/); // B181
    expect(eps.find((e) => e.id === "getWallet")!.curl).toMatch(/\/v1\/wallets\/<id>"$/); // B182
    expect(eps.find((e) => e.id === "getTransfer")!.curl).toMatch(/\/v1\/transfers\/<id>"$/); // B184
  });
  it("reads a scope only from the stated sentence", () => {
    expect(scopeOf("Needs the scope matches:read. More.")).toBe("matches:read");
    expect(scopeOf("No scope here")).toBeNull();
  });
  it("lists every webhook event with what sends it, and states the retry schedule from the sender's constants", () => {
    expect(webhookEventDocs()).toEqual([
      { name: "payment.matched", description: "A run, or two people, matched a payment to its invoice", sent: true },
      { name: "exception.created", description: "A run found something that needs a person", sent: true },
      { name: "sync.completed", description: "A posting, draft journal or reversal in Xero finished", sent: true },
    ]);
    expect(WEBHOOK_DOC.header).toBe("Clearline-Signature");
    expect(WEBHOOK_DOC.retries).toBe("7 attempts at most, waiting 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, 15 hours after each failure");
  });
});
