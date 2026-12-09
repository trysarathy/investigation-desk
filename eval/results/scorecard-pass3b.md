# Scorecard pass 3b (Tron and Ethereum only, payouts by paid date)

Payments in the month: 2006 orders. Loaded into Clearline: 1832 (EUR not supported: 167; provider rows rejected at upload: 7).

| Measure | Result |
|---|---|
| Auto-closed with no human, of loaded payments (final) | 699 of 1832 (38.2%) |
| Matched at payment level (before the batch tie-out) | 1747 of 1832 (95.4%) |
| Exact-match payments (C01) closed automatically, final | 694 of 1880 |
| Exact-match payments (C01) matched at payment level | 1725 of 1880 |
| **False matches** (matched, but the key says a person must look) | **0** |
| **Missed exceptions** (said fine or left silently open, key says exception) | **11** |

## By edge case

| Case | Expected | n | Correct (final) | Correct (payment level) | What Clearline did |
|---|---|---|---|---|---|
| C01 exact_match | auto_ok | 1880 | 694/1880 | 1725/1880 | exception:M5.batch.not_tied ×1030; matched:M5.batch.tied_evidence_separate ×694; not_loaded:EUR entity not supported ×155; suggested_for_review:M5.grouping.proposed_needs_confirmation ×1 |
| C02 underpay_within_tolerance | auto_ok | 8 | 0/8 | 7/8 | exception:M5.batch.not_tied ×4; suggested_for_review:M5.bank.imported_not_verified ×3; not_loaded:EUR entity not supported ×1 |
| C03 underpay_outside_tolerance | exception | 8 | 7/8 | 7/8 | exception:M4.tolerance.underpayment_beyond_band ×7; not_loaded:EUR entity not supported ×1 |
| C04 overpayment | exception | 8 | 7/8 | 7/8 | exception:M4.tolerance.overpayment_beyond_band ×7; not_loaded:EUR entity not supported ×1 |
| C05 late_after_quote_expiry | exception | 8 | 7/8 | 7/8 | exception:M3.window.after_expiry_no_requote ×7; not_loaded:EUR entity not supported ×1 |
| C06 split_payment_one_invoice | auto_ok | 6 | 1/6 | 5/6 | exception:M5.batch.not_tied ×4; not_loaded:EUR entity not supported ×1; matched:M5.batch.tied_evidence_separate ×1 |
| C07 one_tx_several_invoices | exception | 12 | 6/12 | 6/12 | exception:M4.tolerance.overpayment_beyond_band ×6; no_record:no match record (order left open) ×6 |
| C08 duplicate_payment | exception | 6 | 6/6 | 6/6 | exception:M3.window.after_expiry_no_requote ×5; exception:M4.tolerance.overpayment_beyond_band ×1 |
| C09 wrong_network_or_token | exception | 8 | 8/8 | 8/8 | rejected:provider row rejected (BSC unknown network) ×7; exception:M3.currency.token_mismatch ×1 |
| C10 counterfeit_token | exception | 6 | 5/6 | 5/6 | exception:M1.identity.lookalike_token ×5; not_loaded:EUR entity not supported ×1 |
| C11 address_poisoning | exception | 6 | 6/6 | 6/6 | exception:M2.reference.address_poisoning ×6 |
| C12 dust_spam_alongside_payment | auto_ok | 6 | 4/6 | 5/6 | matched:M5.batch.tied_evidence_separate ×4; exception:M5.batch.not_tied ×1; not_loaded:EUR entity not supported ×1 |
| C13 unconfirmed_at_cutoff | exception | 6 | 5/6 | 5/6 | suggested_for_review:M1.finality.pending ×5; not_loaded:EUR entity not supported ×1 |
| C14 refund_partial_or_full | exception | 6 | 6/6 | 6/6 | exception:M4.tolerance.overpayment_beyond_band ×6 |
| C15 provider_completed_nothing_onchain | exception | 6 | 5/6 | 5/6 | exception:M2.reference.no_chain_transfer ×5; not_loaded:EUR entity not supported ×1 |
| C16 onchain_no_provider_record | exception | 6 | 0/6 | 0/6 | no_record:no match record (order left open) ×5; not_loaded:EUR entity not supported ×1 |
| C18 fx_difference_quote_vs_settlement | exception | 8 | 7/8 | 7/8 | exception:M3.quote.invoice_mismatch ×7; not_loaded:EUR entity not supported ×1 |
| C19 month_end_timezone_cutoff | auto_ok | 6 | 0/6 | 5/6 | suggested_for_review:M5.grouping.proposed_needs_confirmation ×5; not_loaded:EUR entity not supported ×1 |
| C20 wrong_decimals_in_export | exception | 6 | 6/6 | 6/6 | exception:M3.provider.received_mismatch ×6 |

Bank-level cases (C17, lines netting two batches or deducting a bank fee): 27 planted; Clearline reports them through the batch tie-out (see M5.batch.not_tied).

## Missed exceptions

- HL-US-2611-00014 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-US-2611-00013's transfer; no provider row of its own)
- HL-SG-2611-00320 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-00319's transfer; no provider row of its own)
- HL-SG-2611-00371 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00417 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-00416's transfer; no provider row of its own)
- HL-SG-2611-00501 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00525 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-00524's transfer; no provider row of its own)
- HL-SG-2611-00609 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00813 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00830 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-US-2611-00339 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-US-2611-00338's transfer; no provider row of its own)
- HL-US-2611-00372 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-US-2611-00371's transfer; no provider row of its own)
