/**
 * v4 M5 (brief §8: "signed webhooks (payment.matched, exception.created, sync.completed) with a retry log"): the webhooks
 * Clearline sends, in the OpenAPI 3.1 `webhooks` field (OpenAPI 3.1.0 §4.8.1 "webhooks", https://spec.openapis.org/oas/v3.1.0#openapi-object).
 * Built only from the sender's own constants (webhooks.ts), so the description cannot drift from what is sent.
 */
import { WEBHOOK_EVENT_HELP } from "./webhook-events";
import { RETRY_AFTER_SECONDS, WEBHOOK_EVENTS, WEBHOOK_RESOURCE, WEBHOOK_SIGNATURE_HEADER, WEBHOOK_STATUSES, type WebhookEvent } from "./webhooks";

const str = { type: "string" } as const;
const SIGNATURE = {
  name: WEBHOOK_SIGNATURE_HEADER, in: "header", required: true, schema: { ...str, pattern: "^t=\\d+,v1=[0-9a-f]{64}$" },
  description: "t=<unix seconds>,v1=<hex HMAC-SHA256 of \"<t>.<raw body>\"> with the endpoint's signing secret. Check it on the raw bytes before parsing, and refuse an old t.",
};
const RETRIES = `Any answer other than 2xx (a redirect too) is a failure. ${RETRY_AFTER_SECONDS.length + 1} attempts at most, waiting ${RETRY_AFTER_SECONDS.join(", ")} seconds after each failure; every attempt is signed again and shown in Developers > Webhooks.`;

function event(type: WebhookEvent) {
  const url = WEBHOOK_RESOURCE[type];
  const data = {
    type: "object", required: ["id", "entity_id", "status", "url"],
    properties: {
      id: { ...str, description: url ? `The record's id, as ${url.replace("/api/control", "GET ")} returns it` : "The id of the accounting-system log row" },
      entity_id: { type: ["string", "null"] },
      status: { ...str, enum: [...WEBHOOK_STATUSES[type]] },
      url: url ? { ...str, const: url, description: "Read the record here with your own key" } : { type: "null", description: "Nothing to read in /v1 yet" },
    },
  };
  const body = {
    type: "object", required: ["id", "type", "created_at", "data"],
    properties: { id: { ...str, description: "The event id; the same on every attempt, so use it to ignore a repeat" }, type: { ...str, const: type }, created_at: { ...str, format: "date-time" }, data },
  };
  return {
    post: {
      operationId: `webhook_${type.replace(".", "_")}`, summary: WEBHOOK_EVENT_HELP[type],
      description: `Ids and a status only: never an amount, an address, a name or a note. ${RETRIES}`,
      parameters: [SIGNATURE], requestBody: { required: true, content: { "application/json": { schema: body } } },
      responses: { "2XX": { description: "Received. Answer within 5 seconds." } },
    },
  };
}

export const OPENAPI_WEBHOOKS = Object.fromEntries(WEBHOOK_EVENTS.map((e) => [e, event(e)])) as Record<WebhookEvent, ReturnType<typeof event>>;
