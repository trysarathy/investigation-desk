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

## USDC adapters (platform plan A5)

`src/lib/clearline/merchant/chain/adapters.ts` defines `UsdcAdapter`: the network, the issuer's native USDC contract and
decimals, the finality rule, the flag and endpoint names, an address check and a reader factory. The live client
(`liveReadersFromEnv`) reads a network through its adapter when one is registered.

- **Registered: Base only.** Circle's native USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, 6 decimals, final at
  the node's `finalized` block (the L2 block whose batch is final on Ethereum) and the depth rule.
- **Off by default.** Base is read only when `CLEARLINE_CHAIN_BASE=1` **and** `BASE_RPC_URL` are set (optional
  `BASE_FALLBACK_RPC_URL` on another host for a second source). `usdcAdapterStatus(env)` says why it is off.
- **Reading is not matching.** Base payments match only after an owner enables Base in `network_config` and its token in
  `token_config` (approval-only, unchanged here).
- Polygon, Arbitrum One and Solana keep their current wiring and register as adapters later.
