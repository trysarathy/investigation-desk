# Clearline theory: records, tolerance, linkage, batches, finality, exceptions, accounting, metrics

Status: **OUTLINE, v0 (13 Dec 2026).** Equations and definitions only. Each section ends with **Code today**
(what `src/lib/clearline/merchant/` does now, from `docs/MATCHING_RULES.md`) and **Gap**. Any change that would
let more payments close automatically, or loosen a tolerance, is **approval-only** (founder sign-off) and ships behind
a measured evaluation (`docs/MATCHING_EVALS.md`). Nothing in this document is a legal, tax or accounting conclusion.
Points that need a qualified accountant or lawyer are marked **[SIGN-OFF]**.

Labels: **[VERIFIED]** = checked against the opened primary source or the code; **[ASSUMPTION]** = not yet checked.

---

## 1. Record model

Five record types, each from a different system, none trusted on its own:

| Symbol | Record | Key | Time | Amount |
|---|---|---|---|---|
| $I$ | Order or invoice (merchant / ERP) | invoice no., quote ID, payment-link ID | issued $t_I$, due $d_I$ | $A_I$ in invoice currency $c_I$ |
| $P$ | Provider record (e.g. gateway export) | provider payment ID, order ref, claimed tx hash | $t_P$ (provider "completed") | claimed received $a_P$ in token $k_P$; status (a **claim**) |
| $C$ | Chain transfer | $(n, h, \ell)$ = network, tx hash, log index; token = $(n, \text{contract})$ | block time $t_C$; confirmations $q$ | $a_C = \text{raw}/10^{\text{decimals}}$ in token $k$ |
| $B$ | Settlement batch (provider report) | batch ID | $t_B$ | gross $G_B$, fees $F_B$, net $N_B = G_B - F_B$ in settlement currency $s$ |
| $K$ | Bank statement line (camt.053/054, MT940, CSV) | statement ID + entry ref | value date $t_K$ | credit $a_K$ in $s$ |

**Match graph.** $\mathcal{G} = (V, E)$ with $V = I \cup P \cup C \cup B \cup K$ and edges only between adjacent layers:
$I\!-\!P$, $P\!-\!C$, $C\!-\!B$ (via $P$), $B\!-\!K$. Cardinalities that occur:

- $I\!:\!C$ = 1:1 (normal), 1:N (partial payments), N:1 (one transfer pays several invoices, rare; always review).
- $C\!:\!B$ = N:1 (many payments, one batch). $B\!:\!K$ = 1:1 normally; N:1 when a bank nets several batches.
- A payment's **evidence chain** is a path $I \to P \to C \to B \to K$. Each edge $e$ carries a state
  $\sigma(e) \in \{\text{proven}, \text{claimed}, \text{pending}, \text{broken}\}$ and a reason (rule ID). The
  EvidenceRail draws exactly this path.

**Proven vs claimed.** An edge is *proven* only when both endpoints' records are on screen and the linking rule
passed on data Clearline read itself (chain via its own reader; bank via an imported statement confirmed by a second
person). A provider status alone makes an edge *claimed*, never proven.

Code today [VERIFIED, `docs/MATCHING_RULES.md`]: tokens identified by $(n,\text{contract})$; reference-first linking
(quote ID, payment link or deposit address); bank evidence levels `none` / `imported_two_person_confirmed` /
`bank_authenticated` (reserved). **Gap:** no explicit per-edge state is stored; it is derivable from rule IDs.

## 2. Amount tolerance and the FX residual

**Expected bank credit for a batch.** With quote rate $x_i$ (settlement currency per token) for payment $i$:

$$\widehat{N}_B = \sum_{i \in B} \big( a_{C,i} - f^{\text{net}}_i \big)\, x_i \;-\; f^{\text{prov}}_B$$

where $f^{\text{net}}_i$ is a network fee borne by the receiver (usually 0 on the receiving side) and
$f^{\text{prov}}_B$ the provider's fee per its fee schedule (fixed + proportional).

**Implied rate** actually delivered:

$$x^{\text{impl}}_B = \frac{a_K + f^{\text{prov}}_B}{\sum_{i \in B} (a_{C,i} - f^{\text{net}}_i)}$$

**FX cost in basis points** (definition from the source pack's paper, candidate citation below):

$$\text{FX cost}_B = 10{,}000 \times \big[\ln E^{\text{bench}} - \ln E^{c}\big]$$

where $E^{c} = x^{\text{impl}}_B$ and $E^{\text{bench}}$ is the benchmark rate at the conversion time from a named
source. All-in cost $=$ FX cost $+$ explicit fees (fees in bps $= 10{,}000 \times \text{fee}/\text{value}$).

**Residual.** $r_B = a_K - \widehat{N}_B$ (signed; shown with its sign).

**Tolerance** is derived from the fee schedule and the rate source, not a fixed %:

$$\tau_B = \underbrace{\sum_{j} \tfrac{1}{2}u_j}_{\text{rounding, one half-unit per conversion/rounding step}}
+ \underbrace{|\widehat{N}_B| \cdot \tfrac{\delta}{10^4}}_{\text{rate-source band}}
+ \underbrace{\epsilon^{\text{fee}}_B}_{\text{fee-schedule uncertainty}}$$

- $u_j$: the unit of the $j$-th rounding (0.01 SGD/USD; $10^{-6}$ for USDT/USDC).
- $\delta$ (bps): the documented spread of the rate source plus drift between quote time and benchmark time,
  $\delta = \text{spread}_{\text{src}} + \max_{t \in [t_q, t_{\text{conv}}]} |\ln E^{\text{bench}}_t - \ln E^{\text{bench}}_{t_q}| \cdot 10^4$.
- $\epsilon^{\text{fee}}_B$: 0 when the provider reports the fee; otherwise the schedule's stated maximum.

**Decision:** $|r_B| \le \tau_B$ → ties, with $r_B$ booked as FX difference; $r_B < -\tau_B$ → underpaid or
short-settled; $r_B > \tau_B$ → overpaid / over-settled. Per payment the same form applies with $A_I$ in place of
$\widehat N$.

Code today [VERIFIED, `docs/MATCHING_RULES.md` "Tolerance policy"]: band $=\max(\text{bps} \times A_I,\ \text{fixed})$,
defaults 50 bps and SGD/USD 5.00, AED 20.00; typed differences first. **Gap:** the band is fixed, not derived from
fee schedule and rate source; no FX-cost-in-bps is computed. Replacing it is **approval-only**.

## 3. Probabilistic linkage (Fellegi–Sunter) for candidates without a reference

For a candidate pair $(a, b)$ (e.g. an unidentified transfer and an open invoice), compare fields
$j \in \{\text{amount}, \text{reference}, \text{address}, \text{time}, \text{network}\}$ into levels $\gamma_j$
(e.g. amount: exact / within $\tau$ / outside). With $m_j(\gamma) = P(\gamma_j \mid M)$ and
$u_j(\gamma) = P(\gamma_j \mid U)$:

$$W(a,b) = \sum_j \log_2 \frac{m_j(\gamma_j)}{u_j(\gamma_j)}, \qquad
P(M \mid \gamma) = \sigma\!\big( W \ln 2 + \operatorname{logit} \pi \big)$$

with prior match rate $\pi$ and logistic $\sigma$. Thresholds $T_\lambda < T_\mu$ are set on labelled data so the
false-match rate $\le \mu$ and false-non-match rate $\le \lambda$:

| $W$ | Decision | UI |
|---|---|---|
| $W \ge T_\mu$ | match **candidate** | Confidence High (still needs a person unless a deterministic rule closes it) |
| $T_\lambda \le W < T_\mu$ | possible match | Needs review, Medium/Low |
| $W < T_\lambda$ | non-match | not shown as a candidate |

**Hard constraints are not weights.** Wrong network, unknown or look-alike token contract, outbound direction and
non-final transfers block a match whatever $W$ is.

**Disagreement (surfaced, not hidden).** The Domain Theorist proposes F–S scoring across the board. The Skeptical CFO
and the code's own history object: the engine is reference-first ("an amount alone never matches; the sender never
decides"), which is what an auditor can re-perform. **Recommendation:** keep deterministic, reference-first rules as
the only path to *auto*-close; use F–S only to (1) rank candidates for unidentified receipts and missing references,
and (2) explain confidence with $\pm$ contributions $\log_2(m_j/u_j)$ in the ConfidenceMeter. Any use of $W$ to close
a payment is approval-only.

Code today [VERIFIED]: no probabilistic scoring; outcomes are rule-based with deciding step and rule ID.
**Gap:** $m$/$u$ estimates need labelled data (EM on unlabelled data is possible but must be validated on held-out
labels).

## 4. Batch matching (one credit, N payments)

**With a provider settlement report listing members** (the normal case) this is verification, not search:
$\sum_{i \in B} g_i = G_B$, $G_B - F_B = N_B$, $|a_K - N_B| \le \tau_B$.

**Without membership** (totals-only report, or a bank credit with no batch ID) it is subset-sum: find
$T \subseteq S$ (candidates in the time window, same provider and currency) with
$\big|\sum_{i \in T} v_i - a_K\big| \le \tau_B$.

- NP-complete in general. Pseudo-polynomial DP over amounts quantised to $q$ (one cent):
  $O(n \cdot a_K/q)$ time; meet-in-the-middle $O(2^{n/2})$ for $n \le 40$. Prune by window, provider and currency.
- Enumerate feasible subsets up to a cap $L$ (e.g. 50). **Ambiguity** $= |\{T : \text{feasible}\}|$; with a prior
  over subsets, report entropy $H = -\sum_T p_T \log_2 p_T$.
- **Never auto-pick when ambiguity $> 1$**: show the candidate combinations, the one a person chose and the leftover
  residual. If the cap is hit, say so ("more than 50 combinations; narrow by date").

Code today [VERIFIED, `docs/MATCHING_RULES.md` step 5]: batches tie when members are known
(`M5.batch.tied_*`); a totals-only report gives `M5.grouping.proposed_needs_confirmation` (a person confirms).
**Gap:** no subset-sum search or ambiguity score; the Batch view (screen D) needs them.

## 5. Calibration: "90%" must mean about 90% correct

On a labelled, held-out set with predicted $p_i$ and outcome $y_i \in \{0,1\}$:

$$\text{Brier} = \frac1N \sum_i (p_i - y_i)^2, \qquad
\text{ECE} = \sum_k \frac{|B_k|}{N}\,\big|\bar y_k - \bar p_k\big|$$

with reliability bins $B_k$ (plot $\bar p_k$ vs $\bar y_k$). Report each bin's $n$ with a Wilson 95% interval.
Confidence labels (High $\ge 0.98$, Medium $0.90$–$0.98$, Low $< 0.90$) are **placeholders** until set from data.
Tuning and held-out sets stay strictly apart (`docs/MATCHING_EVALS.md`).

## 6. Timing, finality and cut-off

**Three finalities per record:**

| Finality | Meaning | Evidence |
|---|---|---|
| Technological | the chain will not revert the block | Ethereum: finalised checkpoint (about two epochs, ~12.8 min) **[ASSUMPTION, source not opened]**; TRON: solidified, confirmed by 19 of 27 SRs **[ASSUMPTION, source not opened]** |
| Economic | reverting costs more than the value | confirmations $q \ge q_{\min}(n, \text{value})$ |
| Legal | settlement is final under contract or law | **not determinable from the chain [SIGN-OFF: lawyer]** |

**Lags.** $\Delta_{PC} = t_C - t_P$, $\Delta_{CB} = t_B - t_C$, $\Delta_{BK} = t_K - t_B$, each with an expected
window per provider (learned, then fixed per period). A lag outside its window is "late", never silently absorbed.

**Cut-off.** For period $[p_0, p_1)$: in transit at $p_1$ = transfers final with $t_C < p_1$ and no bank line with
$t_K < p_1$. Shown as its own balance with evidence, not netted.

**"What was known when".** Every view is computed as of $T$: only records with ingested-at $\le T$ count, so a
closed period can be re-performed exactly.

Code today [VERIFIED, `docs/MATCHING_RULES.md` step 1]: `M1.finality.pending`, TRON 19 / Ethereum 12 confirmations
**[ASSUMPTION in the code's own docs]**. **Gap:** no per-record economic or legal finality, and no as-of recompute.

## 7. Exception taxonomy (detection rule → evidence needed)

| Type | Rule | Evidence shown |
|---|---|---|
| Underpaid | linked $I$–$C$, $r < -\tau$ | invoice, transfer, rate, fee, residual |
| Overpaid | linked $I$–$C$, $r > \tau$ | same, plus the liability proposal |
| Late | $t_C > d_I + g$, or any lag $\Delta$ outside its window | timestamps from each source, the window |
| Wrong network | $n_C \ne n_{\text{quote}}$, or contract $\ne$ canonical for $(k, n)$ | explorer links on both networks |
| Duplicate | one $C$ (same $(n,h,\ell)$) under two $P$, or two $C$ to one $I$ with $\sum a_C > A_I + \tau$ | both records |
| Unidentified | $C$ or $K$ with no candidate $W \ge T_\lambda$ after window $w_{\max}$ | the record, candidates tried |
| Partial batch | $\sum_{i \in B} g_i \ne G_B$, or $|a_K - N_B| > \tau_B$ | report lines, bank line, gap |

Code today [VERIFIED]: these exist as rule IDs (M1–M5) with typed differences. **Gap:** one shared taxonomy name per
type for the UI tabs and metrics.

## 8. Accounting (journal logic) — every line [SIGN-OFF: qualified accountant]

Through a gateway that converts (the merchant never holds tokens):
1. Provider confirms: Dr Receivable from provider / Cr Accounts receivable (customer), at $A_I$.
2. Bank credit: Dr Bank $a_K$; Dr Fees expense $f^{\text{prov}}$; Dr/Cr FX loss/gain $r$ / Cr Receivable from
   provider.

If the business holds stablecoins: classification is unsettled. The IFRS Interpretations Committee's June 2019
agenda decision on cryptocurrency holdings points to IAS 2 (held for sale in the ordinary course) or IAS 38
**[ASSUMPTION, source not opened]**. A stablecoin with an enforceable redemption right against the issuer may be a
financial asset under IAS 32 / IFRS 9. **Clearline does not decide this.** It records the facts each treatment needs.
FX gain/loss measurement follows IAS 21 **[SIGN-OFF]**. Detailed rules: `docs/POSTING_RULES.md` (approval-only).

## 9. Metrics (formulas)

- Auto-match rate $= |\text{auto-closed}| / |\text{payments in period}|$.
- Precision $= TP/(TP+FP)$; recall $= TP/(TP+FN)$, on labelled data only, with Wilson intervals.
- Exception rate (type $e$) $= |\text{exceptions}_e| / |\text{payments}|$.
- Hours saved $= H_{\text{baseline}} - H_{\text{Clearline}}$, both from time logs in the same pilot. **No estimate
  without a measured baseline.**
- Time to close $=$ business days from period end $p_1$ to the period lock.

## 10. Sources

| Source | Status |
|---|---|
| MAS Notice PSN01, "Prevention of Money Laundering and Countering the Financing of Terrorism – Specified Payment Services"; notice dated 2 Apr 2024, last revised 30 Jun 2025 (effective 1 Jul 2025) | [VERIFIED] mas.gov.sg |
| MAS Notice PSN02, "… – Digital Payment Token Service"; dated 2 Apr 2024, last revised 30 Jun 2025 | [VERIFIED] mas.gov.sg |
| Payment Services Act 2019 (passed 14 Jan 2019) | [VERIFIED] MAS page; official citation not opened |
| MAS, "Response to Public Consultation on Proposed Regulatory Approach for Stablecoin-related Activities" (P009-2022), 15 Aug 2023 | [VERIFIED] |
| MAS, "Consultation on Proposed Amendments to the Payment Services Act 2019 for Stablecoins Regulation" (P015-2026), 1 Sep 2026, closed 16 Oct 2026; no response published as of 13 Dec 2026 | [VERIFIED]. **The framework is not yet law under the PS Act.** |
| Du, Huang and Scharfstein, "Competing rails for cross-border payments: banks, fintechs, and stablecoins", BIS Working Papers No 1385 (2026) — the source of the FX-cost definition | [ASSUMPTION] identified from search results; bis.org not opened |
| CPMI, "Considerations for the use of stablecoin arrangements in cross-border payments", Oct 2023 | [ASSUMPTION] not opened |
| G7 Working Group on Stablecoins, "Investigating the impact of global stablecoins", Oct 2019 | [ASSUMPTION] not opened |
| ISO 20022 camt.053 / camt.054 message definitions | [ASSUMPTION] version not checked |
| Fellegi & Sunter (1969), JASA 64(328):1183–1210; Brier (1950), MWR 78(1):1–3; Niculescu-Mizil & Caruana (2005), ICML | [ASSUMPTION] DOIs not opened |
| IFRS IC agenda decision, "Holdings of Cryptocurrencies", June 2019 | [ASSUMPTION] not opened |
| Ethereum and TRON finality documentation | [ASSUMPTION] not opened |

How the MAS notices are used: only to explain what a gateway customer (a licensed payment service provider) must do;
they bind licensed providers, not Clearline. **[SIGN-OFF: lawyer]** whether any Clearline feature (for example
screening, monitoring, or holding records on a provider's behalf) could bring Clearline itself into scope.

The full citation check, with what could not be opened and why, is in the PR description.
