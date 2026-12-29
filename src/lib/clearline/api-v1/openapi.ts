import { OPENAPI_WEBHOOKS } from "./openapi-webhooks";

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
const nstr = { type: ["string", "null"] } as const, amount = { ...nstr, description: "Exact decimal amount; null when no recorded rate gives it a value" };
const list = (item: string) => ({ "200": { description: "One page", content: { "application/json": { schema: { type: "object", required: ["data", "next_cursor"], properties: { data: { type: "array", items: { $ref: `#/components/schemas/${item}` } }, next_cursor: { ...nstr, description: "null on the last page" } } } } } },
  "400": error("A parameter is not valid"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "429": error("Too many requests; see Retry-After") });
const paging = [{ name: "limit", in: "query", schema: { ...int, minimum: 1, maximum: 200, default: 50 } }, { name: "cursor", in: "query", schema: str, description: "next_cursor of the page before" }];
const entity = { name: "entity_id", in: "query", schema: str, description: "Only this entity" };
const MATCH_STATUS = ["matched", "matched_with_difference", "suggested_for_review", "exception"], EXCEPTION_STATUS = ["open", "investigating", "resolved", "written_off"];
const MATCH = {
  id: { ...str, description: "The invoice id: an invoice has one current decision" }, invoice_id: str, entity_id: str, status: { ...str, enum: MATCH_STATUS },
  confidence: { ...str, enum: ["high", "medium", "low"], description: "A stated rule, not a probability: high = matched with no difference, medium = matched with a difference inside your policy, low = a person decides" },
  reason: { ...str, description: "Why, in plain English" },
  reason_facts: { type: "array", items: str, description: "The facts behind a match, as the screens show them, e.g. \"Amount equal\", \"paid to the address issued for this invoice\". Each is read from the stored record; empty when the payment is not matched" },
  rule_id: str, currency: str, invoice_amount: amount, credited_amount: amount, open_amount: amount,
  differences: { type: "array", items: { type: "object", required: ["type", "amount", "currency"], properties: { type: str, amount, currency: str } } },
  transfer_ids: { type: "array", items: str, description: "The ids GET /transfers returns" }, settled: { type: "boolean", description: "The money was also seen on a confirmed bank line" }, decided_at: { ...str, format: "date-time" },
  approved_allocations: { type: ["object", "null"], description: "A match two people approved by hand (one person proposes, a different Approver approves), when there is one; status above stays the reconciliation run's own decision. paid = covered within your tolerance",
    required: ["status", "amount", "payment_ids", "approved_at"], properties: { status: { ...str, enum: ["paid", "part_paid", "over_allocated"] }, amount: { ...str, description: "What the approved allocations cover, in the invoice currency" },
      payment_ids: { type: "array", items: str, description: "The payment, or the wallet receipt (onchain:<network>:<tx>:<log>), each approved allocation comes from" }, approved_at: { ...str, format: "date-time" } } },
};
const EXCEPTION = {
  id: str, invoice_id: { ...nstr, description: "null for a payment no invoice claims" }, entity_id: nstr, type: str, type_label: str, status: { ...str, enum: EXCEPTION_STATUS },
  amount: { type: ["object", "null"], description: "Signed: negative is short of the invoice, positive is over it, or a payment no invoice claims", required: ["value", "currency"], properties: { value: str, currency: { ...str, description: "A currency code, or the token's symbol" } } },
  transfer_id: { ...nstr, description: "The on-chain transfer the exception is about (a receipt no invoice claims, a look-alike sender or token), as GET /transfers/{id} takes it; null for an invoice's exception" }, owner_role: str, assigned: { type: "boolean" }, reason: str, next_step: str, suggested_resolution: nstr,
  opened_at: { ...str, format: "date-time" }, due_at: { ...str, format: "date-time", description: "Opened time plus the age target for its type, as set for its entity in Settings (default: underpayments 3 days, unidentified payments 5, others 3)" }, closed_at: { ...nstr, format: "date-time" },
};
const INVOICE_STATUS = ["open", "part_paid", "review", "exception", "paid", "paid_difference", "overpaid", "void"];
const INVOICE = {
  id: { ...str, description: "The invoice id, as in GET /matches invoice_id" }, entity_id: str, status: { ...str, enum: INVOICE_STATUS, description: "As the Invoices screen says it" },
  customer: { ...nstr, description: "From the invoice or its copy in the accounting system; null when neither names one" },
  issued_at: { ...str, format: "date-time" }, due_on: { ...nstr, description: "A date (YYYY-MM-DD) from the accounting system or the orders file; null when there is none" },
  currency: str, amount: amount, open_amount: { ...amount, description: "What is still owed after matched and approved payments; null when not known" },
  token_amount: { type: ["object", "null"], description: "Set for an invoice priced in a token", required: ["value", "symbol", "network"], properties: { value: str, symbol: str, network: str } },
  network: { ...nstr, description: "The network the payment request named, when one did" }, has_payment: { type: "boolean", description: "A payment record exists for it" },
  exception_id: { ...nstr, description: "The open exception on it, as GET /exceptions returns its id" },
};
const WALLET_STATUS = ["active", "removed"];
const WALLET = {
  id: str, entity_id: str, network: { ...str, description: "e.g. base, ethereum, tron, solana" }, address: { ...str, description: "As listed; EVM addresses compare without case" },
  label: { ...nstr, description: "The name given to it, e.g. Treasury – Base" }, status: { ...str, enum: WALLET_STATUS, description: "removed: taken off the list; kept for the record" },
  tokens: { type: "array", items: str, description: "Listed tokens seen in its incoming transfers, e.g. USDC" }, transfers: { type: "integer", description: "Incoming transfers Clearline has stored for it" },
  last_block: { type: ["integer", "null"], description: "The last block read for it; null when none" }, last_transfer_at: { ...nstr, format: "date-time" },
  lag_blocks: { type: ["integer", "null"], description: "Blocks behind the newest one; null when the wallet is only read at a reconciliation" },
  sync_status: { ...str, description: "As the Wallets screen says it, e.g. Synced, or Read 2026-12-20 09:15 UTC" },
};
export const OPENAPI_V1 = {
  openapi: "3.1.0",
  info: { title: "Clearline API", version: "1.0.0", description: "Read-only. No endpoint moves funds, approves a match or changes the books." },
  servers: [{ url: "/api/control/v1" }],
  security: [{ apiKey: [] }],
  /** What Clearline sends to your endpoint (OpenAPI 3.1 webhooks); signed, not called with an API key. */
  webhooks: OPENAPI_WEBHOOKS,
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
    "/transfers/{id}": { get: { operationId: "getTransfer", summary: "One on-chain transfer by its id", description: "Needs the scope transfers:read. The id is the one in GET /transfers, a match's transfer_ids and an exception's transfer_id: network:tx_hash:log_index (URL-encode it). Takes no query parameters.",
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      responses: { "200": { description: "The transfer", content: { "application/json": { schema: { $ref: "#/components/schemas/Transfer" } } } },
        "400": error("A query parameter was sent"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "404": error("No transfer with this id that this key may see"), "429": error("Too many requests; see Retry-After") } } },
    "/matches": { get: { operationId: "listMatches", summary: "The current decision for each invoice, by invoice id", description: "Needs the scope matches:read. A new reconciliation can change a decision: compare decided_at.",
      parameters: [{ name: "status", in: "query", schema: { ...str, enum: MATCH_STATUS } }, entity, ...paging], responses: list("Match") } },
    "/matches/{id}": { get: { operationId: "getMatch", summary: "One invoice's current decision, by invoice id", description: "Needs the scope matches:read. The id is the invoice_id in GET /matches and in a payment.matched webhook's data.id (URL-encode it). Takes no query parameters.",
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      responses: { "200": { description: "The match", content: { "application/json": { schema: { $ref: "#/components/schemas/Match" } } } },
        "400": error("A query parameter was sent"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "404": error("No match for this invoice id that this key may see"), "429": error("Too many requests; see Retry-After") } } },
    "/exceptions": { get: { operationId: "listExceptions", summary: "Exceptions, oldest first, closed ones included", description: "Needs the scope exceptions:read. Notes and people's names are not returned.",
      parameters: [{ name: "status", in: "query", schema: { ...str, enum: EXCEPTION_STATUS } }, { name: "type", in: "query", schema: str, description: "A type as returned, e.g. M2.reference.unidentified_receipt" }, entity, ...paging], responses: list("Exception") } },
    "/exceptions/{id}": { get: { operationId: "getException", summary: "One exception by its id", description: "Needs the scope exceptions:read. The id is the one in GET /exceptions and in an exception.created webhook's data.id (URL-encode it: it may contain a colon). Takes no query parameters.",
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      responses: { "200": { description: "The exception", content: { "application/json": { schema: { $ref: "#/components/schemas/Exception" } } } },
        "400": error("A query parameter was sent"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "404": error("No exception with this id that this key may see"), "429": error("Too many requests; see Retry-After") } } },
    "/invoices": { get: { operationId: "listInvoices", summary: "Invoices, newest first, with their status and open amount", description: "Needs the scope invoices:read. Read-only: no endpoint changes an invoice.",
      parameters: [{ name: "status", in: "query", schema: { ...str, enum: INVOICE_STATUS } }, entity, ...paging], responses: list("Invoice") } },
    "/invoices/{id}": { get: { operationId: "getInvoice", summary: "One invoice by its id", description: "Needs the scope invoices:read. The id is the one in GET /invoices, the invoice_id in GET /matches and a payment.matched webhook's data.id (URL-encode it). Takes no query parameters.",
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      responses: { "200": { description: "The invoice", content: { "application/json": { schema: { $ref: "#/components/schemas/Invoice" } } } },
        "400": error("A query parameter was sent"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "404": error("No invoice with this id that this key may see"), "429": error("Too many requests; see Retry-After") } } },
    "/wallets": { get: { operationId: "listWallets", summary: "The wallets you listed, with how far each is read", description: "Needs the scope wallets:read. Read-only: Clearline holds no keys and no endpoint changes a wallet.",
      parameters: [{ name: "status", in: "query", schema: { ...str, enum: WALLET_STATUS } }, { name: "network", in: "query", schema: str }, entity, ...paging], responses: list("Wallet") } },
    "/wallets/{id}": { get: { operationId: "getWallet", summary: "One listed wallet by its id", description: "Needs the scope wallets:read. The id is the one in GET /wallets (URL-encode it). Takes no query parameters.",
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      responses: { "200": { description: "The wallet", content: { "application/json": { schema: { $ref: "#/components/schemas/Wallet" } } } },
        "400": error("A query parameter was sent"), "401": error("No key, or one that is unknown, expired or revoked"), "403": error("The key does not have the scope"), "404": error("No wallet with this id that this key may see"), "429": error("Too many requests; see Retry-After") } } },
  },
  components: {
    securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "Authorization: Bearer cl_live_… (or cl_test_…)" } },
    schemas: {
      Transfer: { type: "object", required: Object.keys(TRANSFER), properties: TRANSFER },
      Match: { type: "object", required: Object.keys(MATCH), properties: MATCH },
      Exception: { type: "object", required: Object.keys(EXCEPTION), properties: EXCEPTION },
      Invoice: { type: "object", required: Object.keys(INVOICE), properties: INVOICE },
      Wallet: { type: "object", required: Object.keys(WALLET), properties: WALLET },
      Error: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: str, message: str } } } },
    },
  },
};
