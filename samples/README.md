# Sample files (fictional)

Every file here is fictional: the company (Kestrelbay Synthetic Pte. Ltd.), the bank (Straits Demo Bank), the BIC, the
accounts, the payer and every reference. None of it is a real bank, account or payment.

The three CSV files are the downloadable samples the app serves from `public/samples/` (see
`scripts/samples/make-samples.ts`). The four bank files below sit here only. They describe the same November 2026
statement as `kestrelbay-sample-bank-statement.csv`, with the same amounts and settlement batch IDs (`B-SGD-2026110x`),
in the structured formats a bank sends. Clearline reads them with no column mapping.

| File | Format | What it shows |
|---|---|---|
| `kestrelbay-sample-bank-statement.camt053.xml` | ISO 20022 camt.053.001.08 | Two statements in one file: the SGD account `FICT-SGD-OPS-0001` (11 entries, the CSV statement's) and a USD account `FICT-USD-OPS-0002` holding a credit and its reversal (`RvslInd`). Each settlement credit carries its batch ID as `Refs/EndToEndId` and as `RmtInf/Strd/CdtrRefInf/Ref`. Uploaded to the SGD account, only the SGD statement is read. |
| `kestrelbay-sample-bank-notification.camt054.xml` | ISO 20022 camt.054.001.08 | The three credits of 9 November as a notification. After the camt.053 is imported, all three are duplicates. |
| `kestrelbay-sample-bank-statement.mt940.sta` | SWIFT MT940 | The same SGD statement. `:61:` gives `NONREF` as the customer reference. `:86:` uses SWIFT codes: `/EREF/` is the end-to-end ID, `/REMI/STRD/CUR/` the structured reference. |
| `kestrelbay-sample-bank-interim.mt942.sta` | SWIFT MT942 | The interim report of 9 November, with the three credits checked against its own `:90C:` total. Once it is imported, the same three lines in the MT940 are duplicates. |

Upload them as a bank statement to an account whose number ends in `0001`. Then a second person, an Approver who did
not upload the file, confirms it. A line imported this way is "imported, not bank-authenticated". It can tie a
settlement batch only when its end-to-end ID or structured reference names that batch **and** the amount agrees.
