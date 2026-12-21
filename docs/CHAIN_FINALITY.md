# Chain finality and chain data sources

Clearline reads chains; it never sends a transaction. A transfer read from a chain counts towards a payment only
when it is **final** under the policy below. Code: `src/lib/clearline/merchant/chain/finality.ts` (policy, states,
labels), the readers in the same folder, `src/server/chain-verify.ts` (storing facts, reorgs), migration
`drizzle/0090_chain_finality.sql`.

## Policy per chain

| Network | A transfer is final when | Confirmation count |
|---|---|---|
| Ethereum | its block is at or below the node's **finalized checkpoint** (`eth_getBlockByNumber("finalized")`) | still read and shown; the network's depth (network_config, 12) is a floor |
| TRON | its block is at or below the latest **solidified block** (`walletsolidity/getnowblock`) | still read and shown; the depth (19) is a floor |
| Any other network | it has at least the configured **confirmation depth** | `network_config.confirmations_required`, raised by `CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS` (Polygon, Base and Arbitrum One also keep their finalized-tag check) |

The depth is a floor everywhere because the engine treats a transfer with fewer confirmations than network_config
as pending (`M1.finality.pending`). The env override can only make the depth stricter; a lower value is ignored.
On every network a second receipt read must return the same block (and block hash where the source gives one)
before anything is final. Facts read from a recording (tests, the demo) use the depth only unless the recording
supplies a checkpoint; each stored fact records the rule that was applied (`chain_transfers.finality_rule`).

## States

- **Seen**: the transfer was read, with no confirmation recorded (for example after a reorg reverted it).
- **Confirmed (n)**: in a block with n confirmations, not final yet. Shown on the payment; never counted as received.
  The payment stays open, "awaiting finality".
- **Final**: final under the policy. Only a final transfer can close a payment as chain-verified.

Verification label (payment detail, evidence pack CSV/JSON/PDF):

- **chain-verified (2 sources)**: final, and two independent sources agreed on the transaction hash, token
  contract, amount, sender, recipient and block. Both hosts are stored (`chain_transfers.evidence_host`,
  `second_evidence_host`; `chain_reads.host`, `second_host`), never a key.
- **chain-verified (1 source)**: final on one source (or stored before source counts were kept). Never shown as two.
- Not final, a recorded fixture, or a provider claim: never "chain-verified".

When the two sources disagree, the transaction is **chain data conflicting** (`M1.chain.conflicting`): a typed
exception with an owner, never matched. When a re-read finds a final transfer missing, failed, reorganised out of
its block, in another block or block hash, or any stored transfer with a different amount, sender, recipient or
token contract, the transfer goes back to not final, the payment reopens on that run, and a `CHAIN-REORG-…`
exception (owner Payment Operations, plain-English reason, next step) and an audit entry
(`merchant_chain_reorg_detected`) are written. Reconciliation never closes that exception by itself; a person does.

## Environment variables (names only)

| Variable | Meaning |
|---|---|
| `CLEARLINE_CHAIN_LIVE` | `1` turns live chain reads on (always refused under tests and CI) |
| `CLEARLINE_CHAIN_ETHEREUM_RPC_URL_1`, `CLEARLINE_CHAIN_ETHEREUM_RPC_URL_2` | Ethereum JSON-RPC, source 1 and source 2 (may embed a key; only the host is ever stored) |
| `CLEARLINE_CHAIN_TRON_RPC_URL_1`, `CLEARLINE_CHAIN_TRON_RPC_URL_2` | TRON, TronGrid-API-compatible base URLs, source 1 and source 2 |
| `TRONGRID_API_KEY` | TronGrid key, sent to TRON source 1 (unchanged) |
| `CLEARLINE_CHAIN_TRON_API_KEY_2` | key for TRON source 2, if it needs one |
| `ETHEREUM_RPC_URL`, `ETHEREUM_FALLBACK_RPC_URL`, `TRONGRID_BASE_URL`, `TRON_FALLBACK_BASE_URL`, `TRON_FALLBACK_API_KEY` | the earlier names; still honoured when the new ones are not set |
| `CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS` | raise a network's depth, e.g. `CLEARLINE_CHAIN_POLYGON_CONFIRMATIONS` |
| `ETHERSCAN_API_KEY` | unchanged: used by the investigation desk (`src/lib/chain`), not by these readers |

Two URLs on the same host are not independent: the network then reads as one source (and is labelled so).
Source 2 must answer the same API as source 1. If it cannot (for example a TRON node without the TronGrid
`v1/accounts/…/transactions/trc20` listing), transfers stay not final rather than being called final on one source.

## Free-tier providers (not tested from here; check each provider's current terms)

No account was created and none of these was called while writing this.

Ethereum (JSON-RPC; must support the `finalized` block tag):

- **PublicNode** (`ethereum-rpc.publicnode.com`): free, no key, rate-limited.
- **dRPC** public endpoint (`eth.drpc.org`): free, no key, rate-limited; already the keyless fallback in `src/lib/chain`.
- **Alchemy** free plan: key required; a monthly compute-unit allowance (30M CU/month per docs/ops/HOSTING_PROPOSAL.md).
- **Infura** free plan: key required; a daily credit allowance (3M credits/day per the same document).
- **Etherscan API V2** free key (`ETHERSCAN_API_KEY`): 3 calls/s, 100,000/day; its `proxy` module mirrors some
  JSON-RPC calls but is not a JSON-RPC URL, so it cannot be a source here without an adapter.

TRON (TronGrid-compatible HTTP API: `wallet/*`, `walletsolidity/*`, `v1/accounts/…/transactions/trc20`):

- **TronGrid** (`api.trongrid.io`): free API key (`TRON-PRO-API-KEY`); keyless calls are allowed at a lower rate
  (about 3 requests/s, seen in testing). The natural source 1.
- A second TronGrid-compatible provider for source 2, for example **GetBlock**, **QuickNode**, **Ankr** or
  **NOWNodes**, which advertise free tiers for TRON. Whether each one serves the TronGrid `v1` listing and the
  `walletsolidity` endpoints must be checked before relying on it; TRON's own public full nodes serve `wallet/*` and
  `walletsolidity/*` but not the `v1` listing.
- **TronScan API**: free key, but a different API shape; not usable as a source without an adapter.

## Continuous reading (v4 M1)

`src/lib/clearline/chain-ingest/` follows a wallet from a saved position instead of asking for a time window. One stream
is one address on one network. Read-only: four RPC methods, all reads.

| Step of a run | What happens |
|---|---|
| Same chain? | The block at the saved position must still have the hash we saved. If not, go back to the newest saved block that still holds, mark every transfer after it as rolled back (never deleted), write it down, and read on from there. |
| Second read | Blocks that are deep enough **and** at or below the network's own finalised block are read again. Only a transfer that comes back in the same block becomes final. If the source cannot say what is finalised, nothing becomes final. |
| New blocks | Read in spans. A provider that refuses a span gets a smaller one: limits run from 5 blocks to none (sources in `evm-source.ts`). |

- A transfer is known by (chain id, transaction hash, log index): reading the same blocks twice adds nothing.
- Amounts are whole base units (bigint) with the token's decimals; the raw log is kept beside them.
- A source that has fewer blocks than we already read is **behind**, not changed: nothing is rolled back.
- Base, checked 21 Dec 2026: a block about every 200 ms, posted to Ethereum after about 2 minutes, final there after
  about 20 (https://docs.base.org/base-chain/network-information/transaction-finality).
- Storage (migration 0120): `chain_streams` holds the position, `chain_events` every transfer with its raw log. One saved
  change is one database transaction: position, transfers and audit entries together. A transfer that moved to another
  block has two rows, the old one marked rolled back; the database allows one live row only. Nothing is deleted.
- Schedule (migration 0121): every minute, after the chain checks and webhooks, for at most 6 seconds. Off unless
  `CLEARLINE_CHAIN_LIVE=1`, `CLEARLINE_CHAIN_BASE=1` and `BASE_RPC_URL` are all set; live workspaces only. A new wallet
  starts a day before the entity's first invoice. `chain_stream_tries` keeps the last try, an error word and the next one.
