# Continuous chain reading (v4 M1)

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
- Arbitrum One (B117, checked 22 Dec 2026): a block every 250 ms, up to 8 a second under load
  (https://docs.arbitrum.io/how-arbitrum-works/deep-dives/sequencer); `finalized` = batch posted plus Ethereum finality,
  about 13 minutes (https://docs.arbitrum.io/how-arbitrum-works/reference/finality-and-reorgs). Same adapter, same
  20-minute wait plus the node's finalised block; its own switch `CLEARLINE_CHAIN_ARBITRUM_ONE` and `ARBITRUM_ONE_RPC_URL`.
- Ethereum (B118, checked 22 Dec 2026): 12-second slots, 32 slots an epoch
  (https://ethereum.org/developers/docs/consensus-mechanisms/pos/), a checkpoint final "about two epochs after it is
  proposed" (https://ethereum.org/developers/docs/consensus-mechanisms/pos/gasper/): 64 blocks, at least the configured
  depth, plus the node's finalised block. Reads 50 blocks (10 minutes) at a time. Tokens: USDC (Circle's address, checked
  again 22 Dec 2026) and USDT from `merchant/config.ts`. Ethereum's per-check reads are on whenever `ETHEREUM_RPC_URL` is
  set, so the continuous reader has its own switch `CLEARLINE_CHAIN_STREAM_ETHEREUM=1`.
- Polygon PoS (B119, checked 22 Dec 2026): "1 to 2 second block times" and deterministic finality "in 2 to 5 seconds"
  through milestones, with the `finalized` tag giving the newest final block
  (https://docs.polygon.technology/pos/concepts/finality/finality). The reader waits 5 minutes (60 times the documented
  worst case) AND the node's finalised block, never less than the configured 128 confirmations: 300 blocks at 1 s, 150
  at 2 s. Token: USDC 0x3c49…3359 (Circle's published address, checked again 22 Dec 2026). Same adapter; its own switch
  `CLEARLINE_CHAIN_POLYGON` and `POLYGON_RPC_URL`.
- TRON (B122, checked 22 Dec 2026, source only, not in the scheduled pass yet): `tron-source.ts` reads TRC-20 USDT
  through TRON's own Ethereum-style JSON-RPC (`/jsonrpc`), so the same `syncStream` follows it. TRON's docs
  (https://tronprotocol.github.io/documentation-en/api/json-rpc/): block queries take `latest` / `earliest` / `finalized`,
  log filters take 20-byte hex addresses only, and there is no method that sends a transaction; `eth_getLogs` allows
  5,000 blocks per call by default (hosted gateways may differ), so a refusal halves the span as on every network.
  Chain id 0x2b6653dc (728126428). Facts keep the per-check reader's forms (id without 0x, base58 addresses, place of
  the log in its transaction, found from the receipt), so one transfer stays one fact whichever reader saw it first.
  The log's place is read from `wallet/gettransactioninfobyid` on the same host, the call the per-check reader uses, and
  the log is found in its `log` list by content (B170, checked 24 Dec 2026:
  https://tronprotocol.github.io/documentation-en/api/http/block-and-tx-query/gettransactioninfobyid/), so the receipt
  order no longer has to be checked live. The 19-block wait is checked too (24 Dec 2026,
  https://tronprotocol.github.io/documentation-en/mechanism-algorithm/dpos: solidified once 70% of the active SRs, 19 of
  27, have built on the block; ~3 s blocks), and the reader also waits for TRON's `finalized` block. In the scheduled
  pass since B172 (migration 0140), behind its own switch `CLEARLINE_CHAIN_STREAM_TRON=1` (TRON's per-check reads are
  on whenever `TRONGRID_API_KEY` is set, so that key alone never starts it). It reads TronGrid's JSON-RPC,
  `https://api.trongrid.io/jsonrpc` (https://developers.tron.network/reference/json-rpc-api-overview), or `/jsonrpc` on
  `TRONGRID_BASE_URL`, with the key in `TRON-PRO-API-KEY` (https://developers.tron.network/reference/rate-limits: 300
  credits a second shared by everyone without a key, so the key is required). Block time 3 s (a missed slot only makes
  it longer, https://developers.tron.network/docs/block), so the pass stays 4 blocks behind the head and waits 19.
  `chain_streams_due` now returns only wallets of the networks that are on, so a TRON or Ethereum wallet whose network
  is off never takes one of the 50 places ahead of a wallet that can be read.
- Solana (B124, checked 22 Dec 2026; in the scheduled pass since B174, behind two switches): `solana-source.ts` reads USDC (mint
  `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, https://developers.circle.com/stablecoins/usdc-contract-addresses) with
  slots as block numbers: head is `getSlot` confirmed, final is `getSlot` finalized; a slot without a block in `getBlocks`
  (https://solana.com/docs/rpc/http/getblocks) is answered as `skipped:<slot>`. A span is read by account:
  `getSignaturesForAddress` (https://solana.com/developers/docs/rpc/http/getsignaturesforaddress, newest first, 1,000 a
  page) on the wallet's USDC token accounts, then `getTransaction`; decoding is shared with the per-check reader. Before it
  joins the pass, one live read must measure how many pages a busy wallet costs.
  The Postgres store keeps Solana transfers as the per-check reader writes them (B173, migration 0141): base58 signature,
  the slot's base58 blockhash, the exact mint, final as `finalized_checkpoint`; a Solana wallet may exist in the
  database, but none can be listed yet. Since B174 (migration 0142) the scheduled pass reads Solana wallets when both
  `CLEARLINE_CHAIN_SOLANA=1` and `CLEARLINE_CHAIN_STREAM_SOLANA=1` are set with `SOLANA_RPC_URL`, at most 3 signature
  pages and 100 `getTransaction` reads per span (a busy slot fails the try as `too_many_reads`). Slots 200–400 ms
  (https://solana.com/developers/docs/defi/finality, checked 24 Dec 2026): 50 slots behind the head, 32 to wait and the
  node's `finalized` slot.
- Sizes by time (B109, `timing.ts`): each pass measures the block time from the chain and keeps 10 seconds behind the
  newest block, reads 10 minutes of chain at a time (at most 10,000 blocks) and waits at least 20 minutes before a
  transfer can be final. Base at 200 ms: 50, 3,000 and 6,000 blocks; at 2 s: 5, 300 and 600.
- Storage (migration 0120): `chain_streams` holds the position, `chain_events` every transfer with its raw log. One saved
  change is one database transaction: position, transfers and audit entries together. A transfer that moved to another
  block has two rows, the old one marked rolled back; the database allows one live row only. Nothing is deleted.
- Matching: a final transfer becomes a chain fact (`chain_transfers`) after each pass, but only on a network and token the
  workspace works with, so today only where the founder turns Base on. It stays one fact if the per-check reader stored it
  first. A transfer to a listed wallet waits for a person; it is never matched by amount alone.
- If the chain replaces a block under a fact, the fact stops being final in the same saved change, an exception opens, and
  a payment matched on it goes back to review. In the same block it can become final again by itself; in another block a
  person decides. A transfer whose own block still holds is left alone, however far apart the saved blocks are.
- Schedule (migration 0121): every minute, after the chain checks and webhooks, for at most 6 seconds. Off unless
  `CLEARLINE_CHAIN_LIVE=1`, `CLEARLINE_CHAIN_BASE=1` and `BASE_RPC_URL` are all set; live workspaces only. A new wallet
  starts a day before the entity's first invoice. `chain_stream_tries` keeps the last try, an error word and the next one.
