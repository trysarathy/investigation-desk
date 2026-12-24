/**
 * v4 M5 (mockup 07-developers, "API docs ↗"): the readable API reference, built only from OPENAPI_V1 and the webhook
 * constants, so the page can never describe an endpoint, parameter or field that the API does not have. No I/O.
 */
import { OPENAPI_V1 } from "./openapi";
import { RETRY_AFTER_SECONDS, WEBHOOK_EVENTS, WEBHOOK_SIGNATURE_HEADER } from "./webhooks";
import { WEBHOOK_EVENT_HELP } from "./webhook-events";

type Schema = { type?: string | readonly string[]; enum?: readonly string[]; description?: string; format?: string; minimum?: number; maximum?: number; default?: unknown; items?: Schema; $ref?: string; properties?: Record<string, Schema> };
export interface DocParam { name: string; type: string; description: string }
export interface DocField { name: string; type: string; description: string }
export interface DocEndpoint { id: string; method: "GET"; path: string; url: string; summary: string; description: string; scope: string | null; params: DocParam[]; item: string | null; fields: DocField[]; errors: { status: string; description: string }[]; curl: string }

const BASE = OPENAPI_V1.servers[0].url;

/** "string", "string or null", "one of: open, resolved", "integer, 1 to 200, default 50". */
export function typeText(s: Schema): string {
  if (s.$ref) return s.$ref.split("/").at(-1) ?? "object";
  const types = (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []) as string[];
  let t = types.filter((x) => x !== "null").map((x) => (x === "array" && s.items ? `list of ${typeText(s.items)}` : x)).join(" or ") || "object";
  if (s.format === "date-time") t += " (date and time, UTC)";
  if (s.enum) t = `one of: ${s.enum.join(", ")}`;
  const range = s.minimum !== undefined && s.maximum !== undefined ? `, ${s.minimum} to ${s.maximum}` : "";
  const def = s.default !== undefined ? `, default ${String(s.default)}` : "";
  return `${t}${range}${def}${types.includes("null") ? ", or null" : ""}`;
}

/** The scope a path needs, read from its description ("Needs the scope matches:read."). */
export const scopeOf = (description: string): string | null => /Needs the scope ([a-z_]+:[a-z]+)/.exec(description)?.[1] ?? null;

const schemas = OPENAPI_V1.components.schemas as unknown as Record<string, { properties: Record<string, Schema> }>;

function itemOf(responses: Record<string, unknown>): string | null {
  const ok = responses["200"] as { content?: { "application/json"?: { schema?: { $ref?: string; properties?: { data?: { items?: { $ref?: string } } } } } } } | undefined;
  const schema = ok?.content?.["application/json"]?.schema;
  // a page of records (data: [...]) or, for one record by its id (B179), the record itself
  return (schema?.properties?.data?.items?.$ref ?? schema?.$ref)?.split("/").at(-1) ?? null;
}

export function apiEndpoints(): DocEndpoint[] {
  return Object.entries(OPENAPI_V1.paths).map(([path, ops]) => {
    const op = (ops as { get: { operationId: string; summary: string; description: string; parameters: { name: string; schema: Schema; description?: string }[]; responses: Record<string, { description: string }> } }).get;
    const item = itemOf(op.responses);
    const props = item ? schemas[item]?.properties ?? {} : {};
    return {
      id: op.operationId, method: "GET" as const, path, url: `${BASE}${path}`, summary: op.summary, description: op.description, scope: scopeOf(op.description),
      params: op.parameters.map((p) => ({ name: p.name, type: typeText(p.schema), description: p.description ?? "" })),
      item, fields: Object.entries(props).map(([name, s]) => ({ name, type: typeText(s), description: s.description ?? "" })),
      errors: Object.entries(op.responses).filter(([k]) => k !== "200").map(([status, r]) => ({ status, description: r.description })),
      // a placeholder, never a real key: the page shows how to send one
      curl: path.includes("{") ? `curl -H "Authorization: Bearer cl_live_…" "https://<your Clearline address>${BASE}${path.replace(/\{(\w+)\}/g, "<$1>")}"`
        : `curl -H "Authorization: Bearer cl_live_…" "https://<your Clearline address>${BASE}${path}?limit=50"`,
    };
  });
}

/** Webhook events as the Developers screen offers them; an event with no help text is not sent yet. */
export const webhookEventDocs = () => WEBHOOK_EVENTS.map((name) => {
  const help = (WEBHOOK_EVENT_HELP as Record<string, string>)[name];
  return { name, description: help ?? "Not sent yet: it comes with the accounting sync.", sent: !!help };
});

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const wait = (s: number) => (s < 3600 ? plural(s / 60, "minute") : plural(s / 3600, "hour"));
export const WEBHOOK_DOC = {
  header: WEBHOOK_SIGNATURE_HEADER,
  retries: `${RETRY_AFTER_SECONDS.length + 1} attempts at most, waiting ${RETRY_AFTER_SECONDS.map(wait).join(", ")} after each failure`,
};
