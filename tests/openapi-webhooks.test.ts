import { describe, expect, it } from "vitest";
import { OPENAPI_V1 } from "@/lib/clearline/api-v1/openapi";
import { signedDelivery, webhookBody, WEBHOOK_EVENTS, WEBHOOK_STATUSES, type WebhookEvent } from "@/lib/clearline/api-v1/webhooks";
import { createHmac } from "node:crypto";

type Schema = { type?: unknown; required?: string[]; properties?: Record<string, Schema>; enum?: string[]; const?: unknown; pattern?: string };
const hook = (e: WebhookEvent) => OPENAPI_V1.webhooks[e].post;
const bodySchema = (e: WebhookEvent) => hook(e).requestBody.content["application/json"].schema as unknown as Schema;

/** A small check of a value against the subset of JSON Schema the description uses. */
function conforms(v: unknown, s: Schema): boolean {
  if (s.const !== undefined && v !== s.const) return false;
  if (s.enum && !s.enum.includes(v as string)) return false;
  const types = s.type === undefined ? null : ([] as unknown[]).concat(s.type);
  const kind = v === null ? "null" : typeof v === "object" ? "object" : typeof v;
  if (types && !types.includes(kind)) return false;
  if (kind === "object") {
    const o = v as Record<string, unknown>;
    if ((s.required ?? []).some((k) => !(k in o))) return false;
    if (s.properties && Object.keys(o).some((k) => !(k in s.properties!))) return false;
    return Object.entries(s.properties ?? {}).every(([k, sub]) => !(k in o) || conforms(o[k], sub));
  }
  return true;
}

describe("OpenAPI webhooks describe exactly what the sender sends", () => {
  it("lists the three events and nothing else, each a signed POST", () => {
    expect(Object.keys(OPENAPI_V1.webhooks)).toEqual([...WEBHOOK_EVENTS]);
    for (const e of WEBHOOK_EVENTS) {
      const [sig] = hook(e).parameters;
      expect(sig).toMatchObject({ name: "Clearline-Signature", in: "header", required: true });
      expect(hook(e).description).toMatch(/7 attempts at most, waiting 60, 300, 1800, 7200, 21600, 54000 seconds/);
    }
  });
  it("every body the sender builds, for every status, fits its description", () => {
    for (const e of WEBHOOK_EVENTS) for (const status of WEBHOOK_STATUSES[e]) {
      const body = webhookBody({ id: "evt_1", type: e, at: new Date("2026-12-23T05:00:00Z"), recordId: "rec_1", entityId: null, status });
      expect(conforms(JSON.parse(JSON.stringify(body)), bodySchema(e))).toBe(true);
    }
  });
  it("refuses a body with another event's type, an unknown status, an extra field or a missing one", () => {
    const ok = webhookBody({ id: "evt_1", type: "payment.matched", at: new Date(0), recordId: "inv_1", entityId: "ent_1", status: "matched" });
    const s = bodySchema("payment.matched");
    expect(conforms({ ...ok, type: "sync.completed" }, s)).toBe(false);
    expect(conforms({ ...ok, data: { ...ok.data, status: "posted" } }, s)).toBe(false);
    expect(conforms({ ...ok, data: { ...ok.data, amount: "10.00" } }, s)).toBe(false);
    const { data: _d, ...noData } = ok;
    expect(conforms(noData, s)).toBe(false);
  });
  it("names the /v1 record to read, and none for sync.completed", () => {
    expect(bodySchema("payment.matched").properties!.data.properties!.url.const).toBe("/api/control/v1/matches");
    expect(bodySchema("exception.created").properties!.data.properties!.url.const).toBe("/api/control/v1/exceptions");
    expect(bodySchema("sync.completed").properties!.data.properties!.url.type).toBe("null");
  });
  it("the header pattern matches a real signature, and that signature verifies", () => {
    const secret = "s".repeat(40), body = webhookBody({ id: "evt_2", type: "exception.created", at: new Date(0), recordId: "x", entityId: null, status: "open" });
    const { raw, signature } = signedDelivery(body, secret, 1_766_466_000);
    expect(signature).toMatch(new RegExp(hook("exception.created").parameters[0].schema.pattern));
    expect(signature).toBe(`t=1766466000,v1=${createHmac("sha256", secret).update(`1766466000.${raw}`).digest("hex")}`);
  });
  it("never puts money, an address or a name in a body", () => {
    for (const e of WEBHOOK_EVENTS) expect(Object.keys(bodySchema(e).properties!.data.properties!)).toEqual(["id", "entity_id", "status", "url"]);
  });
});
