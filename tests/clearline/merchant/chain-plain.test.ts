/**
 * A4: chain-read reasons and run error codes in plain English. The inputs are the reasons the readers and the time
 * budget really produce (and the engine's exception text that quotes them).
 */
import { describe, expect, it } from "vitest";
import { plainChainReason, plainRunError } from "@/lib/clearline/merchant/chain/plain";
import { CHAIN_RETRIED_NEXT_RUN } from "@/lib/clearline/merchant/chain";

const inException = (reason: string) => `Chain data unavailable for one ethereum read (live (rpc.example.invalid), 2026-12-01T00:00:00.000Z): ${reason}. Nothing is treated as received or missing.`;

describe("plainChainReason", () => {
  it.each([
    [`${CHAIN_RETRIED_NEXT_RUN} (this run's 30 s of chain reads were used up)`, /ran out of time before it reached this payment/],
    [`${CHAIN_RETRIED_NEXT_RUN} (the read took longer than 8 s)`, /did not answer in time/],
    ["eth_getLogs needed more than 400 requests for this window", /history is too long for the chain data provider's current plan/],
    ["primary eth_getLogs: HTTP 429", /limiting how often/],
    ["primary eth_blockNumber: HTTP 401", /refused the request\. Check the provider URL and key/],
    ["both providers failed (primary: HTTP 503; fallback: HTTP 502)", /is not working right now/],
    ["recorded outage (HTTP 503)", /is not working right now/],
    ["Two chain data providers disagree on this order's transaction", /different answers/],
  ])("%s", (reason, sentence) => {
    expect(plainChainReason(reason)).toMatch(sentence);
    expect(plainChainReason(inException(reason))).toMatch(sentence); // the same when quoted in the exception
  });

  it("anything else gets a safe sentence that never says the money arrived or is missing", () => {
    expect(plainChainReason(`${CHAIN_RETRIED_NEXT_RUN} (the read failed)`)).toBe("Clearline could not read the chain for this payment. Nothing is treated as received or missing; it is read again on the next run.");
  });
});

describe("plainRunError", () => {
  it.each([
    ["ACCESS_403", /no longer has access/],
    ["PG_57014", /took too long/],
    ["PG_40001", /at the same time/],
    ["PG_23505", /refused part of the run's work/],
    ["INVALID_REQUEST", /something missing or wrong/],
    ["INTERNAL", /went wrong inside Clearline/],
    ["SOMETHING_NEW", /stopped before it finished/],
  ])("%s", (code, sentence) => expect(plainRunError(code)).toMatch(sentence));
});
