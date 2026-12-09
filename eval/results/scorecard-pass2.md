# Scorecard pass 2 (full-precision rates)

Payments in the month: 2006 orders. Loaded into Clearline: 1380 (EUR not supported: 200; provider rows rejected at upload: 426).

| Measure | Result |
|---|---|
| Auto-closed with no human, of loaded payments (final) | 0 of 1380 (0.0%) |
| Matched at payment level (before the batch tie-out) | 1293 of 1380 (93.7%) |
| Exact-match payments (C01) closed automatically, final | 0 of 1410 |
| Exact-match payments (C01) matched at payment level | 1267 of 1410 |
| **False matches** (matched, but the key says a person must look) | **0** |
| **Missed exceptions** (said fine or left silently open, key says exception) | **11** |

## By edge case

| Case | Expected | n | Correct (final) | Correct (payment level) | What Clearline did |
|---|---|---|---|---|---|
| C01 exact_match | auto_ok | 1410 | 0/1410 | 1267/1410 | exception:M5.batch.not_tied ×1267; not_loaded:EUR entity not supported ×143 |
| C02 underpay_within_tolerance | auto_ok | 8 | 0/8 | 8/8 | exception:M5.batch.not_tied ×8 |
| C03 underpay_outside_tolerance | exception | 8 | 7/8 | 7/8 | exception:M4.tolerance.underpayment_beyond_band ×7; not_loaded:EUR entity not supported ×1 |
| C04 overpayment | exception | 8 | 6/8 | 6/8 | exception:M4.tolerance.overpayment_beyond_band ×6; not_loaded:EUR entity not supported ×2 |
| C05 late_after_quote_expiry | exception | 8 | 8/8 | 8/8 | exception:M3.window.after_expiry_no_requote ×8 |
| C06 split_payment_one_invoice | auto_ok | 6 | 0/6 | 6/6 | exception:M5.batch.not_tied ×6 |
| C07 one_tx_several_invoices | exception | 12 | 5/12 | 5/12 | exception:M4.tolerance.overpayment_beyond_band ×5; no_record:no match record (order left open) ×5; not_loaded:EUR entity not supported ×2 |
| C08 duplicate_payment | exception | 6 | 6/6 | 6/6 | exception:M3.window.after_expiry_no_requote ×6 |
| C09 wrong_network_or_token | exception | 8 | 8/8 | 8/8 | rejected:provider row rejected (BSC unknown network) ×5; exception:M3.currency.token_mismatch ×3 |
| C10 counterfeit_token | exception | 6 | 6/6 | 6/6 | exception:M1.identity.lookalike_token ×6 |
| C11 address_poisoning | exception | 6 | 4/6 | 4/6 | exception:M2.reference.address_poisoning ×4; not_loaded:EUR entity not supported ×2 |
| C12 dust_spam_alongside_payment | auto_ok | 6 | 0/6 | 6/6 | exception:M5.batch.not_tied ×6 |
| C13 unconfirmed_at_cutoff | exception | 6 | 6/6 | 6/6 | suggested_for_review:M1.finality.pending ×6 |
| C14 refund_partial_or_full | exception | 6 | 6/6 | 6/6 | exception:M4.tolerance.overpayment_beyond_band ×6 |
| C15 provider_completed_nothing_onchain | exception | 6 | 6/6 | 6/6 | exception:M2.reference.no_chain_transfer ×6 |
| C16 onchain_no_provider_record | exception | 6 | 0/6 | 0/6 | no_record:no match record (order left open) ×6 |
| C18 fx_difference_quote_vs_settlement | exception | 8 | 8/8 | 8/8 | exception:M3.quote.invoice_mismatch ×8 |
| C19 month_end_timezone_cutoff | auto_ok | 6 | 0/6 | 6/6 | suggested_for_review:M5.grouping.proposed_needs_confirmation ×6 |
| C20 wrong_decimals_in_export | exception | 6 | 5/6 | 5/6 | exception:M3.provider.received_mismatch ×5; not_loaded:EUR entity not supported ×1 |
| CNET network_not_enabled | unsupported | 470 | 470/470 | 470/470 | rejected:provider row rejected: network not enabled ×421; not_loaded:EUR entity not supported ×49 |

Bank-level cases (C17, lines netting two batches or deducting a bank fee): 19 planted; Clearline reports them through the batch tie-out (see M5.batch.not_tied).

## Missed exceptions

- HL-SG-2611-00276 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-00275's transfer; no provider row of its own)
- HL-SG-2611-00321 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00362 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-00361's transfer; no provider row of its own)
- HL-US-2611-00206 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00460 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-00459's transfer; no provider row of its own)
- HL-SG-2611-00529 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-US-2611-00321 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00723 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-SG-2611-00893 C16 onchain_no_provider_record: no match record (order left open) (funds arrived at the deposit address; no gateway record)
- HL-US-2611-00427 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-US-2611-00426's transfer; no provider row of its own)
- HL-SG-2611-01056 C07 one_tx_several_invoices: no match record (order left open) (paid inside HL-SG-2611-01055's transfer; no provider row of its own)
