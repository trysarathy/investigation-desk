# BVNK connector

Imports a merchant's BVNK transactions into Clearline without a file. Clearline only reads: it never holds or moves
money, and it never writes to BVNK.

Labels: [VERIFIED] read in BVNK's public docs on 2026-12-07; [ASSUMPTION] not published there, so a setting the live
test decides; [GUESS] a judgement with no source.

## How it works

1. **Mapping (Finance or Payment Operations).** Settings → BVNK connection → *Save the BVNK mapping*. This saves an
   ordinary mapping template ("BVNK transactions (API)") from BVNK's fields to the provider-export fields a CSV upload
   uses. A wrong field name is fixed by saving version 2 on the Uploads page, without a code change.
2. **Connect (Admin).** Entity, environment (sandbox or live), wallet ID, Hawk Auth ID and Key, and optionally the
   webhook public key. The credentials are sealed under `CLEARLINE_KMS_KEYS` (a fresh data key per value, bound to
   the organisation and connection) and never shown again. Without a KMS key, connecting is refused.
3. **Pull now (Finance or Payment Operations).** Choose a date range (two real calendar days, inclusive, at most 366;
   "not in the future" is judged by the latest time zone, so a merchant east of UTC can pull its own today).
   The pull signs each request with Hawk, reads every page and stores the raw records as a new upload, mapped and
   validated. A person confirms it on the Uploads page, as for a CSV, and brings it into reconciliation.
4. **Money in only.** A record whose `type` is present and is not IN (a payout, fee or conversion) is left out and
   counted in the sync log; it is never imported as a customer payment. A record without a `type` is kept [ASSUMPTION]
   and must still map as a payment to be accepted. Every field the mapping reads is filled with an empty value when a
   record lacks it, so a record with too little data is rejected as one row in validation rather than failing the pull.
5. **Dedup.** The upload goes through the same validation and normalisation as a CSV: a payment already imported (by CSV
   or by an earlier pull) is reported as a duplicate or as "already present" and is not created a second time. The
   key is the payment ID (`uuid`). Different facts under the same ID are a conflict, never an overwrite.
6. **Webhook.** `POST /api/control/provider-webhooks/<connectionId>`. The `x-signature` header must be the base64
   HMAC-SHA256 of the raw body under the webhook public key; unsigned or wrongly signed deliveries get `400 Refused.`
   and are audited. A verified event is stored once per `eventId` (BVNK retries), its transaction kept only encrypted,
   and the next Pull now processes it as one more record (the API's own copy wins if both are present). BVNK itself
   advises re-checking the API after a webhook, which the pull does. The webhook key is sealed separately from the
   API key: a delivery opens only the webhook key, and an unsigned or malformed delivery is refused before any key is
   opened. An event whose payload can no longer be opened is consumed and counted, never left to block later pulls.
7. **Sync log.** Settings shows last sync, last successful sync, and the last 20 pulls with range, status, record
   count, webhook events consumed, the upload, and the error in plain words.

## What BVNK publishes and what is assumed

| Item | Status | Where in code |
|---|---|---|
| Hawk auth, HMAC-SHA256, no payload hash | [VERIFIED] | `src/lib/clearline/provider-api/hawk.ts` |
| Sandbox host `api.sandbox.bvnk.com` | [VERIFIED] | `BVNK_HOSTS` |
| Live host `api.bvnk.com` | [ASSUMPTION] | `BVNK_HOSTS` |
| `GET /ledger/v1/transactions`, `walletId`, `filterMode` CREATED_AT / UPDATED_AT | [VERIFIED] | `bvnkPullConfig` |
| Paging `page` from 0, `size` up to 100 | [VERIFIED] | `bvnkPullConfig` |
| Date-range parameter names `startDate` / `endDate`, `YYYY-MM-DD` | [ASSUMPTION] | `bvnkPullConfig.dateRange` |
| Records under `content` in the page envelope | [ASSUMPTION] | `bvnkPullConfig.recordsPath` |
| Record field names (`uuid`, `reference`, `status`, `displayCurrency`, `paidCurrency`, `feeCurrency`, `exchangeRate`, `address`, `transactions[]`, `dateCreated`, `expiryDate`) | [ASSUMPTION] | `BVNK_MAPPING` (editable template) |
| Fee is in the display (fiat) currency | [ASSUMPTION] | `BVNK_MAPPING.fee` |
| Webhook `x-signature` = base64 HMAC-SHA256 of raw body, keyed with the hook's public key | [VERIFIED] | `verifyBvnkWebhook` |
| Webhook body has `event`, `eventId`, `timestamp`, `data` | [VERIFIED] | `verifyBvnkWebhook` |
| Webhook `data` is the transaction in the same shape as the API record | [ASSUMPTION] | `verifyBvnkWebhook` |
| Status words: COMPLETE → paid, UNDERPAID → underpaid, OVERPAID → overpaid, PENDING / PROCESSING → pending; EXPIRED and CANCELLED rejected | COMPLETE, UNDERPAID, PENDING, EXPIRED, CANCELLED [VERIFIED] as report values; OVERPAID, PROCESSING [ASSUMPTION] | `BVNK_MAPPING.status` |

## Testing

No sandbox keys yet, so everything is tested against a local stand-in that follows the fields above
(`tests/clearline/provider-api/bvnk-standin.ts`), with fictional values only:

- `npx vitest run tests/clearline/provider-api/bvnk.test.ts`: Hawk string and header, webhook signature accepted and
  rejected, pull with a date range and paging, wrong credentials, and the mapping.
- Control tests (PostgreSQL 16, see `scripts/db/setup-local.sh`):
  `npx vitest run --config vitest.control.config.ts tests/control/bvnk-connector.test.ts`: connect, encrypted
  credentials, pull with a date range, dedup against a CSV import, webhook refused/accepted/processed, and the error in
  the sync log.

**Live testing needs BVNK sandbox keys.**

## Adding another provider (e.g. Triple-A)

Add one entry to `CONNECTORS` in `src/lib/clearline/provider-api/connectors.ts` (settings and credentials schemas, a
`PullConfig`, the webhook check, the record id and a starting mapping) and allow its id in the
`provider_api_connections.connector` check. Credentials storage, Pull now, the sync log, the webhook receiver and the
upload pipeline are shared.
