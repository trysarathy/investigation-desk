# Clearline pilot guide

For a finance or payment-operations team trying Clearline for 30 days. One page; plain English.

## What Clearline does

Clearline matches each stablecoin payment you received to the order or invoice it paid, and shows **why**: your order,
your provider's record, the on-chain transfer, the settlement and your bank line, side by side. Anything that doesn't
agree exactly becomes an exception with a reason and a next step, for a person to decide. A second person approves.
Every decision is recorded, and you can download an evidence pack and a journal file for your accounting system.

## What Clearline does not do

- It never holds, sends or converts money or tokens. It only reads.
- It doesn't decide for you: an amount alone never closes a match, and nothing is written off without a second person.
- During the pilot, upload **anonymised or sample files only** until a data agreement is signed.

## Who you need

| Role | Does | Notes |
|---|---|---|
| Admin | Sets up the workspace and invites people | Cannot upload or approve, by design |
| Finance | Uploads files, runs reconciliation, prepares decisions | |
| Approver | Approves or rejects what Finance prepared | Must be a different person from Finance |

Admins and Approvers set up two-factor sign-in (a passkey or an authenticator app) within 24 hours.

## Your first day (about 30 minutes)

1. Sign up at https://app.clearlineconnect.org ("Create your account"). You land on **How to get started**, a checklist
   that ticks itself off as you go.
2. **Setup:** add your entity (legal name, currency: SGD, USD or AED, and time zone).
3. **Admin page:** invite one Finance person and one Approver.
4. **Finance → Uploads:** upload your orders or invoices first, then your provider's payment export. Check the
   suggested column mapping, validate, confirm with a short reason, then **Bring into reconciliation**.
5. **Runs → Run reconciliation.** Open **Payments** to see each payment and why it matched or not.
6. **Exceptions:** each has an owner, a reason and a next step. The Approver decides on **Approvals**.
7. **Month-end / Accounting export / Evidence packs** when you're ready.

## Getting your files

- **Provider export:** the transactions or settlement report from your stablecoin payment provider, as CSV or Excel.
  It needs, per payment: your order reference, amount, token (e.g. USDT), network (e.g. Tron), transaction hash and
  the provider's payment ID.
- **Orders or invoices:** from your billing system or accounting software, as CSV or Excel.
- **Bank statement** (optional): CSV, MT940 or camt.053. A second person confirms a bank statement upload.

No files yet? "How to get started" has sample files for a fictional company (entity ENT-SG-SYN, SGD).

## Support

Reply to any Clearline e-mail, or write through clearlineconnect.org. During the pilot, expect a reply the same
working day (Singapore time). If something looks wrong in a match, send the payment's reference and a screenshot;
never send keys or passwords.
