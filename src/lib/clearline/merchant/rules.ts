import type { Step } from "./types";

/** Every rule the engine can decide or record with. IDs are stable: M<step>.<area>.<rule>. */
export const RULES = {
  "M1.chain.unavailable": { step: 1, text: "Chain data for this order's deposit address or transaction could not be read: shown as unavailable, never matched; retried on the next run." },
  "M1.chain.conflicting": { step: 1, text: "Two chain data providers disagree on this order's transaction (chain data conflicting): never matched; a person checks the chain and the providers." },
  "M1.identity.network_disabled": { step: 1, text: "The transfer is on a network that is not enabled (or not configured)." },
  "M1.identity.unknown_token": { step: 1, text: "The (network, contract) pair is not a configured token." },
  "M1.identity.lookalike_token": { step: 1, text: "Same symbol as a configured token but a different contract." },
  "M1.identity.wrong_network": { step: 1, text: "A3: the transfer reached this order's deposit address on another EVM network than the one it was issued for. Never credited: the provider does not hold funds on that network." },
  "M1.identity.address_poisoning": { step: 1, text: "A3: address poisoning suspected: a zero-value or dust transfer to a deposit address from an address that looks like a real sender at both ends, or a transfer to an address that matches a deposit address only at both ends. Never credited." },
  // v3 (docs/DECISIONS.md B6): issuer freeze reads only ever hold a payment back; they never let one close
  "M1.identity.issuer_frozen_deposit": { step: 1, text: "v3: the token issuer has frozen this order's deposit address on that token's contract: the funds there cannot be moved. Exception (Treasury), never matched." },
  "M1.identity.issuer_frozen_sender": { step: 1, text: "v3: the token issuer has frozen the address that sent this transfer. A fact, not a judgement of the sender: the payment is held for review and never closes automatically." },
  "M1.identity.issuer_freeze_unknown": { step: 1, text: "v3: the issuer freeze check was attempted for this transfer's sender or deposit address and could not be read. 'Could not check' is never 'not frozen': held for review." },
  "M1.finality.pending": { step: 1, text: "Fewer confirmations than the network's finality rule: ignored and recorded as pending." },
  "M2.reference.unattributed": { step: 2, text: "The transfer reaches no deposit address issued for an order." },
  "M2.reference.unidentified_receipt": { step: 2, text: "B-05: a final inbound transfer of a configured token reached a deposit address issued for an order, but no provider record claims it (by its transaction, or by its quote or link): an unidentified receipt (possible misdirected funds or a missing provider record), one Treasury exception per transfer. Never matched, credited or closed." },
  "M2.reference.no_chain_transfer": { step: 2, text: "The provider reports a payment but no transfer reached this order's deposit address." },
  "M2.reference.provider_ref_mismatch": { step: 2, text: "The provider record names a different quote or link than the deposit address." },
  "M2.reference.wrong_network": { step: 2, text: "A3: the provider record names a transaction on another network than the one the order's quote or link was issued for." },
  "M2.reference.address_poisoning": { step: 2, text: "A3: the provider record's transaction paid an address that matches this order's deposit address only at both ends (address poisoning suspected)." },
  "M3.currency.invoice_currency": { step: 3, text: "The invoice is not in the entity's functional currency." },
  "M3.currency.token_mismatch": { step: 3, text: "The token received is not the token quoted for that deposit address." },
  "M3.direction.outbound": { step: 3, text: "The transfer leaves a deposit address instead of arriving at one." },
  "M3.window.before_quote": { step: 3, text: "The transfer predates the quote." },
  "M3.window.after_expiry_no_requote": { step: 3, text: "The transfer arrived after the quote expired and the provider did not re-quote." },
  "M3.quote.invoice_mismatch": { step: 3, text: "The quoted amount at the quoted rate does not equal the invoice." },
  "M3.provider.transfer_ambiguous": { step: 3, text: "The provider names a transaction without a log index, and several of its transfers reach this order's address: the engine does not choose one." },
  "M3.quote.terms_unknown": { step: 3, text: "The source files lack quote terms this order needs (rate, quoted amount or window): the engine abstains; nothing is derived or assumed." },
  "M3.provider.no_record": { step: 3, text: "A final, referenced transfer has no provider record." },
  "M3.provider.received_mismatch": { step: 3, text: "The provider's received amount differs from the chain." },
  "M3.batch.unknown_batch": { step: 3, text: "The provider names a settlement batch that does not exist." },
  "M3.batch.held_by_provider": { step: 3, text: "Shown as completed but held for review and in no settlement." },
  "M4.provider.credit_mismatch": { step: 4, text: "Credited amount is not received × executed rate (half-up)." },
  "M4.tolerance.sender_side_fee": { step: 4, text: "Received < quoted by at most the network-fee bound, and the provider claims paid." },
  "M4.tolerance.requote_after_expiry": { step: 4, text: "Transfer after expiresAt and the provider re-quoted: the rate part is a re-quote." },
  "M4.tolerance.rate_difference": { step: 4, text: "Executed rate differs from the quoted rate." },
  "M4.tolerance.underpayment": { step: 4, text: "Received < quoted beyond the sender-fee bound: the rest stays owed." },
  "M4.tolerance.overpayment": { step: 4, text: "Received > quoted: the excess is a customer-overpayment liability." },
  "M4.partial.balance_link_open": { step: 4, text: "A balance link is still unpaid: the open balance is part paid, not overdue." },
  "M4.match.no_difference": { step: 4, text: "Credited equals the invoice exactly." },
  "M4.exact.no_quote_terms": { step: 4, text: "Quote terms are not in the files, yet the payment is exact: one final chain_client transfer on the configured contract to the order's issued deposit address, one provider record linked by the order's own reference, paid, credited = the invoice to the minor unit in the same currency. Matched; step 5 still applies." },
  // v1 (Phase 0, approval-only): invoices priced directly in a token. Same conditions as M4.exact.no_quote_terms.
  "M4.exact.token_priced": { step: 4, text: "The invoice is priced in a token. Matched only when the payment is exact and linked by reference: one final chain_client transfer on the configured contract of exactly the invoice's token on its network, to the order's issued deposit address, one provider record linked by the order's own reference, paid, and received = the invoice's token amount to the base unit. Step 5 still applies. The fiat value comes only from a recorded rate; without one it is flagged as needing a rate." },
  "M4.token_priced.token_mismatch": { step: 4, text: "The invoice is priced in one token but was paid in another token or on another network: review, with the amount received typed as price_token_mismatch." },
  "M4.token_priced.amount_difference": { step: 4, text: "The token received differs from the invoice's token amount by any amount (even one base unit): review, with the difference typed as price_token_amount. Never matched with a difference automatically." },
  "M4.token_priced.not_exact": { step: 4, text: "The invoice is priced in a token and the amount is exact, but another condition of an exact payment linked by reference does not hold (one transfer, one provider record by the order's reference, read from the chain, paid, no part payment or refund): review." },
  "M4.tolerance.within_band": { step: 4, text: "|difference| ≤ min(pct × invoice, abs): matched with difference, write-off proposed." },
  "M4.tolerance.writeoff_threshold": { step: 4, text: "Within the band but above the write-off threshold: review." },
  "M4.tolerance.explained_outside_band": { step: 4, text: "Outside the band but fully explained by typed items: review." },
  "M4.tolerance.underpayment_beyond_band": { step: 4, text: "Underpayment beyond the band: exception." },
  "M4.tolerance.overpayment_beyond_band": { step: 4, text: "Overpayment beyond the band: exception." },
  "M4.tolerance.unexplained": { step: 4, text: "A difference with no typed explanation: exception (abstain)." },
  "M5.bridge.timing_prior_batch": { step: 5, text: "Merchant-day payments settled in an earlier batch are bridged out (and earlier-day payments in)." },
  "M5.bridge.timing_next_batch": { step: 5, text: "Next-day payments inside this provider day are bridged in (and later-batch payments out)." },
  "M5.bridge.held_by_provider": { step: 5, text: "Payments held by the provider are bridged out of the merchant day." },
  "M5.batch.currency_mismatch": { step: 5, text: "v1 (decision 9): a batch is evaluated in its own currency (an other-currency bank account's, e.g. USD under an SGD entity). A payment in another currency than its batch, or a bank line naming the batch in another currency, is an exception: amounts are never converted to tie." },
  "M5.batch.not_tied": { step: 5, text: "A batch ties only when gross − fees − refunds = net = the bank line, to the cent; otherwise exception." },
  "M5.bank.imported_not_verified": { step: 5, text: "A csv_import bank line alone never makes settlement verified (unless the policy allows it). Since v1 Phase 0.5 an exact payment (matched at step 4) is no longer held by it (M5.batch.tied_evidence_separate; the rule is then recorded as a note); a payment with any difference is still held in review by it." },
  // v1 Phase 0.5 (founder decisions 12–16): the evidence-level split
  "M5.batch.tied_evidence_separate": { step: 5, text: "An exact payment in a batch that ties to the cent, whose bank line is imported (not bank-authenticated): matched. Settlement is not verified; the bank evidence level (none, or imported and confirmed by a second person) is shown apart and never raises the match." },
  "M5.grouping.proposed_needs_confirmation": { step: 5, text: "No batch ID: a grouping is only proposed and never auto-closed. Since v1 Phase 0.5 it no longer holds an exact payment whose provider record names a batch in the settlement report (M5.grouping.matched_settlement_unlinked); it holds everything else as before." },
  "M5.grouping.matched_settlement_unlinked": { step: 5, text: "An exact payment (matched at step 4) whose provider record names a settlement batch in the report, but whose settlement is batch totals only (the grouping is only proposed): matched. Settlement is not linked and not settled; bank evidence none. Recorded with a 'settlement not linked' note; it never closes a grouping or proposes a settlement journal." },
  // v1/ledger-grade part 3: single-use evidence (src/lib/clearline/merchant/evidence-use.ts, drizzle/0091)
  "M5.evidence.single_use": { step: 5, text: "Evidence is used once (UTXO-style): a chain transfer, a bank line or a settlement line settles exactly one payment (a bank line: one batch), or is split across named payments in parts that sum exactly to it. Evidence another payment already holds, or that two payments claim at once, is refused: exception, never matched. Re-running on the same data is not a reuse." },
  "M5.batch.tied_verified": { step: 5, text: "An exact payment in a tied, verified batch is matched at step 5." },
} as const satisfies Record<string, { step: Step; text: string }>;

export type RuleId = keyof typeof RULES;

/** Journal proposal rules (phase 5). Patterns derived from the case figures [ASSUMPTION: Document A not available; reconcile]. */
export const JOURNAL_RULES = {
  "J.confirmation.chain_evidenced": { text: "A provider confirmation is proposed only for a record backed by a final, referenced inbound transfer that agrees with the chain." },
  "J.confirmation.overpayment_liability": { text: "Credit beyond the invoice goes to Customer overpayments (liability), never to AR." },
  "J.writeoff.on_approval": { text: "A proposed write-off has a matching entry, to post only after the rc5 two-person approval." },
  "J.settlement.verified_batch": { text: "Settlement is proposed only for a tied batch whose settlement is verified." },
  "J.settlement.refund_netted": { text: "A refund netted in a verified settlement is its own entry, Dr Sales refunds / Cr Provider clearing (Document A, Case 2)." },
  "J.revaluation.period_end": { text: "v1 (decision 9, pending sign-off): an other-currency balance (receivable from the provider / provider clearing) is revalued at the period-end rate recorded at most 24 h before the period's end; the difference to its carrying value goes to Unrealised FX gain/loss. No rate: no entry, the balance needs a rate. Proposed only, never posted." },
  "J.receipt.approved_match": { text: "v4 P3 (B99, pending sign-off): a payment to the company's own wallet with no provider record, matched to invoices by two people: Dr Stablecoins in own wallet / Cr AR for what they matched, at the rate they approved. The part nobody has matched is not booked." },
} as const satisfies Record<string, { text: string }>;
export type JournalRuleId = keyof typeof JOURNAL_RULES;

/**
 * Whether a rule is in force. Always true in the product. It exists only so docs/plan/RC6_RULE_PROOFS.md can
 * show, by editing this one line in a scratch copy, that each rule's test fails without the rule.
 */
export const active = (id: RuleId | JournalRuleId): boolean => id.length > 0;
