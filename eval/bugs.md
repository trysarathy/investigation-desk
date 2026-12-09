# Bugs and gaps, drafted as GitHub issues (NOT filed)

Found while running a synthetic month as a gateway customer on 9 Dec 2026 (local build of `v1/integrated`). Effort: S = under a day, M = 1–3 days, L = a week or more. Evidence paths are inside `eval/`.

---

### B-01 · Must-fix · S — Status words after row 20 are rejected as `unmapped_status`
**What happened:** The mapping step only offers status words it sees in the first 20 preview rows. "Overpaid", "Underpaid" and "Partially paid" first appeared later, so 25 valid provider rows were rejected. [VERIFIED]
**Expected:** Scan the whole file (or at least its distinct status values) before asking the user to map them.
**Fix:** Collect `distinct(status)` over all rows at parse time; show every unmapped word in the mapping form.

### B-02 · Must-fix · S — Exact `quote × rate == invoice` check rejects normal rounded exports
**What happened:** With FX rates exported to 4 decimals (common), 1,067 of 1,067 payments failed `M3.quote.invoice_mismatch` and **0 payments matched**. [VERIFIED, `data-pass1-4dp-rates/`] (`src/.../match.ts` ~line 277.)
**Expected:** Accept a difference up to the rounding the rate's precision can cause (e.g. ±0.5 × 10^-dp × quoted amount, or ±1 minor unit after rounding), and record the difference.
**Fix:** Tolerance derived from the exported rate's decimal places; show "rounding difference" separately from a real FX mismatch.

### B-03 · Must-fix · M — One odd payment holds the whole settlement batch open
**What happened:** `noUnexplained` in the batch tie-out fails the batch if any payment in it is unexplained. 402 payments that matched perfectly stayed open because a neighbour in the same batch was an exception. Auto-closed fell from 95.4% (payment level) to 38.2%. [VERIFIED]
**Expected:** Tie out the batch with the known exceptions carved out ("batch ties except PAY-…, SGD 1,039.90 explained by exception EX-…"), close the clean payments, keep the odd one open.
**Fix:** Partial tie-out: `net = sum(clean) + sum(exceptions) − fees`; close clean lines when the bank line matches.

### B-04 · Must-fix · S — Bank tie-out compares free-text account strings
**What happened:** The bank file said account "…0111", the settlement report said "FHB-SG-0000111". Every batch failed `netEqualsBankLine` although the upload already knows which configured bank account the file belongs to. [VERIFIED]
**Fix:** Compare the batch's target account with the upload's `bank_account_id` (and its known aliases / last 4 digits), not the raw strings.

### B-05 · Must-fix · M — Receipts with no provider record are invisible (C16)
**What happened:** 5 of 5 on-chain receipts to a merchant deposit address with no gateway record produced no exception. [VERIFIED] This is the case auditors care about most (unidentified receipts / possible misdirected funds).
**Fix:** After a run, list every transfer to a known deposit address that no payment claimed, as an "unidentified receipt" exception with owner Treasury.

### B-06 · Should-fix · M — One transfer paying several invoices leaves the extra invoices silently open (C07)
**What happened:** The first invoice is flagged as overpaid; the other invoices paid by the same transfer get no record at all (6 missed). [VERIFIED]
**Fix:** When an overpayment equals the sum of other open invoices for the same customer, suggest a grouped allocation (needs second-person confirmation); otherwise flag the open invoices as "possibly paid in TX …".

### B-07 · Should-fix · S — Duplicates and refunds get the wrong label
Duplicates (C08) show as "late / overpaid"; refunds (C14) as "overpaid". Caught, but the reason and next step are wrong, so the analyst does the wrong thing. [VERIFIED]
**Fix:** Same sender + same amount + same order within N days → `duplicate_payment`; negative provider/settlement line with Type=refund → `refund`.

### B-08 · Should-fix · M — Upload order is a hidden dependency; conflicts are permanent
Loading the settlement-per-payment file before the settlement report put 1,256 rows "in conflict". Re-uploading the right file counted them as duplicates and skipped them. A confirmed upload cannot be deleted or re-mapped. The only way out was a fresh database. [VERIFIED]
**Fix:** (a) Show the required order on the Uploads page and block out-of-order files with a clear message; (b) allow "retry conflicted rows" after the missing file arrives; (c) allow an Admin to void a confirmed upload with a reason (audited), before any run uses it.

### B-09 · Should-fix · L — Polygon, Solana, Base, BSC not supported
303 of 421 Polygon/Solana rows rejected `unknown_token`; ~24% of a realistic Asian gateway month. [VERIFIED for this data] The networks are in config but disabled.
**Fix:** Turn on Polygon (EVM, same code path) first; Solana needs SPL token and signature-based identity.

### B-10 · Should-fix · M — EUR settlement entities not offered
Entities can only be SGD, USD or AED; 167–200 EUR payments could not be loaded. [VERIFIED]

### B-11 · Should-fix · M — Built for one merchant; a gateway has many
Uploads are scoped to one entity, so a gateway with 30 merchants must split every export by currency/entity first. [VERIFIED]
**Fix:** A "merchant/entity" column mapped at upload; rows routed to entities.

### B-12 · Should-fix · S — Month-end and accounting default to the current calendar month
All data was November; pages opened on December and showed almost nothing. [VERIFIED]
**Fix:** Default to the latest month with data or open exceptions.

### B-13 · Should-fix · M — No settlement journals (bank and fees)
1,327 provider-confirmation journals, all balanced, but no Dr Bank / Dr Fees / Cr Clearing for the 26 tied batches. [VERIFIED] Clearing never empties.

### B-14 · Must-fix (before any large customer) · M — Bring-in of 13,000 provider rows does not finish
At 10× volume, "Bring into reconciliation" for the 13,179-row provider export and the 13,124-row settlement file did not finish inside 5 minutes; nothing was written. 1,300-row files take 1–2 s. [VERIFIED] On Vercel a request is also capped by the function time limit. [ASSUMPTION]
**Fix:** Move bring-in to the job queue in chunks (e.g. 1,000 rows), show progress, resume on failure.

### B-15 · Nice-to-have · S — 1,119 exceptions, all "Unassigned", hash-like IDs
Owners default to Treasury but unassigned; IDs like `EX-22e4fe…-23`. [VERIFIED]
**Fix:** Readable IDs (`EX-2611-00023`), auto-assign by reason, group knock-on exceptions under their cause.

### B-16 · Nice-to-have · S — Uptime workflow never runs
`.github/workflows/uptime.yml` is scheduled, but GitHub only runs scheduled workflows from the default branch (`main`), and work lives on `v1/integrated`. [VERIFIED from GitHub docs behaviour]
**Fix:** Merge to main, or use an external monitor (e.g. a free uptime service).

### B-17 · Nice-to-have · S — Evidence packs unsigned without a signing key
Locally: "No signing key is configured: daily roots and packs are marked UNSIGNED". [VERIFIED locally] Check the live deployment has the key set before a pilot.

### Observations, not bugs
- Two people minimum plus mandatory authenticator for Approvers/Admins is a good control, but adds ~5 minutes of onboarding. Keep it; explain it up front.
- Address-poisoning, counterfeit-token, finality and "provider says paid but nothing on-chain" messages are excellent: plain English, with a next step.
