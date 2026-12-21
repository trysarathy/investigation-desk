/** v4 M5 part 2: the OpenAPI 3.1 description of /v1, only of what exists. Served at /api/control/v1/openapi.json. */
const str = { type: "string" } as const, int = { type: "integer" } as const;
const error = (description: string) => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } });
const TRANSFER = {
  id: { ...str, description: "network:tx_hash:log_index; stable, use it to avoid duplicates" }, network: str, tx_hash: str, log_index: int, entity_id: { type: ["string", "null"] },
  token: { type: "object", required: ["contract", "symbol", "decimals"], properties: { contract: str, symbol: { type: ["string", "null"], description: "null when the contract is not on Clearline's issuer list" }, decimals: int } },
  amount: { ...str, description: "Exact decimal amount" }, amount_base_units: { ...str, description: "Exact integer amount in the token's base units" },
  from: str, to: str, block: int, block_time: { ...str, format: "date-time" }, confirmations: { ...int, description: "As counted when the transfer was last read" }, final: { type: "boolean" },
  source: { ...str, enum: ["chain_client", "recorded_fixture", "seed_fictional"], description: "chain_client = read from the chain; the others are sample data" },
};
export const OPENAPI_V1 = {
  openapi: "3.1.0",
  info: { title: "Clearline API", version: "1.0.0", description: "Read-only. No endpoint moves funds, approves a match or changes the books." },
  servers: [{ url: "/api/control/v1" }],
  security: [{ apiKey: [] }],
  paths: {
    "/transfers": {
      get: {
        operationId: "listTransfers", summary: "On-chain transfers Clearline has read, newest first", description: "Needs the scope transfers:read. A payment provider's own claims are never listed as transfers.",
        parameters: [
          { name: "network", in: "query", schema: str, description: "Only this network, e.g. ethereum or tron" },
          { name: "limit", in: "query", schema: { ...int, minimum: 1, maximum: 200, default: 50 } },
          { name: "cursor", in: "query", schema: str, description: "next_cursor of the page before" },
        ],
        responses: {
          "200": { description: "One page", content: { "application/json": { schema: { type: "object", required: ["data", "next_cursor"], properties: { data: { type: "array", items: { $ref: "#/components/schemas/Transfer" } }, next_cursor: { type: ["string", "null"], description: "null on the last page" } } } } } },
          "400": error("A parameter is not valid"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "429": error("Too many requests; see Retry-After"),
        },
      },
    },
  },
  components: {
    securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "Authorization: Bearer cl_live_… (or cl_test_…)" } },
    schemas: {
      Transfer: { type: "object", required: Object.keys(TRANSFER), properties: TRANSFER },
      Error: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: str, message: str } } } },
    },
  },
};
