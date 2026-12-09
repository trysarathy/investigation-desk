# Competitors and alternatives

Checked 9 Dec 2026 from public pages. A vendor page shows what the vendor advertises, not measured performance. [VERIFIED] below means "the source says this", not "I tested it".

| Alternative | What it is | Strength vs Clearline | Where Clearline can win |
|---|---|---|---|
| **Spreadsheet + block explorer** (the real incumbent) | VLOOKUPs, Etherscan/Tronscan checks at month-end | Free, flexible, already in use | Clearline caught address poisoning, counterfeit tokens, wrong decimals and "paid but nothing on-chain" in seconds; spreadsheets usually miss these [ASSUMPTION] |
| **Bitwave** | Enterprise crypto subledger, stablecoin AR/AP and payments | SOC 1 Type II and SOC 2 Type II [VERIFIED: bitwave.io/blog/bitwave-hedera-institutional-payments]; multi-entity; Xero app listing [VERIFIED: apps.xero.com/uk/app/bitwave]; partnered with BVNK [VERIFIED: pymnts.com] | Bitwave is built around *your own wallets and payments*. Clearline is built around *a gateway's three-way tie-out*: provider record ↔ chain ↔ bank settlement batch. Narrower, cheaper, faster to set up [GUESS] |
| **Cryptio** | Subledger and "multi-way" reconciliation engine for regulated digital-asset firms | SOC 1 & SOC 2 Type 1 and 2, audited by PwC; "400+ regulated institutions" [VERIFIED: cryptio.co/solutions/reconciliation] | Enterprise sales cycle and price [ASSUMPTION]. Clearline can be self-serve for a mid-size gateway or merchant |
| **Request Finance** | Crypto invoicing, AP/AR, accounting sync | Xero / QuickBooks / NetSuite integrations [VERIFIED: request.finance/pricing]; 1,400–2,300+ companies [VERIFIED: G2 / Software Advice] | Request matches payments *it created the invoice for*. It does not reconcile a third-party gateway's export against the chain and bank |
| **The gateways themselves** (Triple-A, HitPay, BVNK…) | Settlement + merchant dashboard | Triple-A is an MAS Major Payment Institution [VERIFIED: thepaypers.com]; HitPay "settles and reconciles" Triple-A stablecoin payments in its own dashboard [VERIFIED: fintechnews.sg] | A gateway's dashboard reconciles the gateway's own view. It cannot be the independent check of itself. Clearline is the *independent* control a merchant's auditor or the gateway's own finance team can point to |

## What the strongest alternatives have that Clearline lacks
1. A SOC 2 report (Bitwave, Cryptio). Clearline's own security page says it has none [VERIFIED earlier]. For a regulated MPI like Triple-A this will come up in procurement.
2. Live ERP posting (Bitwave, Request). Clearline exports a file and marks it "sandbox only".
3. Breadth of chains.

## How Clearline can be better than the rest (not just cheaper)
1. **Own the three-way tie-out for gateways**: provider status ↔ on-chain transfer ↔ bank settlement batch, per batch, with partial tie-out (B-03). Nobody above advertises exactly this.
2. **Be the "independent proof" product**: the signed, tamper-evident evidence pack and audit chain already exist. Sell it as "what your auditor and MAS inspector can check without trusting the gateway".
3. **Plain-English exceptions with a next step** — already the best part of the product. Add auto-grouping so the queue shows causes, not 1,119 rows.
4. **Onboarding in an hour, not a quarter**: fix the mapping traps (B-01, B-02, B-04, B-08) so a customer's real export works the first time.

Sources: bitwave.io; apps.xero.com/uk/app/bitwave; pymnts.com (BVNK–Bitwave); cryptio.co/solutions/reconciliation; request.finance/pricing; g2.com/products/request-finance; thepaypers.com/payments/company-information/triplea; fintechnews.sg (HitPay–Triple-A).
