# Timed first-time-user test (spec §3 WOW 1, §14 step 12)

**Status: script only. No sessions have been run; there are no results yet.** Aashmiin runs these sessions. Nothing below is a finding; fill in the results table after each session and keep every number with its n.

WOW 1 acceptance: 3 first-time testers reach matched results without help, in under 5 minutes from opening the sign-up page.

## Who
- 3 people who have never seen Clearline. Best: someone who does month-end close or payment ops at a company that receives USDT/USDC. Second best: any finance person.
- Not: team members, agents, or anyone who watched the replay demo. Record how each tester was found.

## Setup (before the tester arrives)
- A deployment built from the stack you are testing (preview or local), and its URL.
- The three fictional sample files from `/samples/` (provider settlement report, bank statement, invoices/orders), in a folder the tester can reach. Do not use any real customer data.
- A stopwatch and this sheet. Screen recording only with the tester's written OK.
- Say only: "You run month-end close. Please use this product to see which of last month's payments match which invoices. Think out loud. I can't help you; if you're stuck for 2 minutes, say so and we'll stop that task."

## Tasks (timed separately; stop the clock at the moment described)

| # | Task, as said to the tester | Clock starts | Clock stops | Success means |
|---|---|---|---|---|
| T1 | "Create an account for your company." | Sign-in page open | Get started page of their own organisation shows | Account created with the e-mailed code, no help |
| T2 | "Load last month's files." | Get started shown | Upload validation report shows for all three files | All three files confirmed |
| T3 | "Find out which payments are matched." | T2 done | Tester points at a matched payment and reads its reason aloud | Reason sentence read correctly |
| T4 | "Can you close last month? What's stopping you?" | T3 done | Tester names an open exception from the Close cockpit | Names at least one exception type and its count |
| T5 (public console, no sign-in) | "Try it with the demo company." on `/clearline/first-close` | Page open | Summary line ("… of … invoices matched") shows | Demo run finished, no help |

WOW 1 time = T1 + T2 + T3. Pass: under 5:00 and no help.

## What to write down per task
Time (mm:ss), success yes/no, help given yes/no (any hint counts as help), where they hesitated more than 10 s, their words when stuck (verbatim), anything they misread.

## Results

| Tester | Date | Background (no names) | T1 | T2 | T3 | T4 | T5 | WOW 1 time | Help? | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | |
| 2 | | | | | | | | | | |
| 3 | | | | | | | | | | |

## After the sessions
- Every stuck point becomes a roadmap row with the tester's words; nothing is quoted outside the company without the tester's permission.
- n = 3 says whether the flow works without help; it says nothing about demand or price.
- Known gap going in (B35, LATER.md): the paste-wallets First close page is on the public console, not inside the signed-in app, so T2 in the signed-in app is by file upload.
