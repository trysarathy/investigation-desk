# The sample company

A **sample company** is a fictional merchant organisation inside the live app, for people invited to explore Clearline
without touching real data. It is labelled **"Sample · fictional data"** on every screen and every export. A platform
operator creates it from the platform console in one click. It is then filled with 60 days of the demo workspace
(`src/lib/clearline/demo/workspace.ts`), through the app's normal services.

## For the operator

1. Open `/control/platform`. The console exists only with `CLEARLINE_PLATFORM_CONSOLE=1`, and only for a platform
   operator.
2. In **Sample company**, click **Create sample company**.
3. The console then builds the company in short steps of a few seconds each. It shows where the build is, for example
   "Day 12 of 60 · 24 of 127 steps".
   - Keep the page open while it builds.
   - If you leave the page, come back and click **Continue building**. The build resumes where it stopped.
   - Every step can be repeated safely.
4. You become the company's Admin. The MFA gate applies to you as usual.
5. To let other people in, invite them to the sample company as members.
6. **Reset sample company** builds a fresh company. When the new one is ready:
   - every real person's active membership moves to it, with the same role and entity scope;
   - their memberships of the old company end;
   - the old company is marked retired.

   Nothing is deleted, and both organisations record the reset in their audit history.

There is one current sample company at a time. A second **Create** is refused; use **Reset** instead.

## What it holds

The data is Kestrelbay Pte. Ltd., a fictional Singapore merchant, with two entities (KB-SG in SGD and KB-SG-USD in USD):
205 invoices and 282 stablecoin transfers from 22 October to 20 December 2026, on Ethereum, Base, Tron and Solana, with
provider records, settlements and bank lines. Base and Solana are on for a sample company only (decision B85). To move the
window, change `FIRST_DAY` in `scripts/sample/make-sample-pack.ts` and regenerate. On top of that:

A company made before 21 December 2026 (Northwind) keeps its results, but its reconciliation is refused with a message
that says to reset it: the sample chain data no longer holds its transfers.

| Built by | What |
| --- | --- |
| The setup wizard's own functions (`prov_add_entity`, `prov_add_bank_account`, `prov_mark_step`), acting as the operator (Admin) | Entities with the **approved default policy**, and bank accounts (last four characters only) |
| `ingestAdapterOutput` then `runReconciliation`, as the fictional Finance person, once per day and entity | 120 reconciliation runs, with the matches and exceptions the engine finds |
| `proposeWriteoff` (Finance) and `decideWriteoff` (the fictional Approver, a different person) | 24 write-offs prepared: 10 approved and 14 waiting |
| `assignException` | Every open exception owned by Finance |
| `monthEndPack` and `evidencePack` | Each entity's November month-end pack and evidence pack (PDF and CSV), as audited exports |
| `createTradeCase`, `importMt700`, `uploadTradeDocument` and `runTradeCrossCheck` | Two trade cases, Wool World Pty Ltd → CoatsRUs Pte Ltd (Dragon Bank, Kangaroo National Bank). WW-2026-0471 has the planted set and exactly its three findings: LATE_SHIPMENT, INVOICE_OVER_TOLERANCE and PORT_OF_DISCHARGE_MISMATCH. WW-2026-0471-C has the clean set and no findings. |

### The fictional people

The company has four fictional people, each with an email at `@sample-company.invalid` and **no accounts row**. None of
them can ever sign in; the sign-in also refuses every `.invalid` address. They exist only so that the work is done by
the right roles. For example, the preparer of a write-off is never its approver.

| Name | Role |
| --- | --- |
| Mei Ling Tan (fictional) | Finance |
| Arjun Nair (fictional) | Approver |
| Siti Rahman (fictional) | Payment Operations |
| Daniel Koh (fictional) | Viewer |

### Timing

Measured on the development machine against PostgreSQL 16, with a step budget of 3 s:

- 30 s for the whole build, in about 10 console steps (21 December 2026, 60 days, two entities).
- The longest single step took 3.3 s.
- A day-and-entity unit takes 0.2–0.4 s.
- An export unit takes 0.5–0.8 s.

## How it stays apart

**Data mode.** The organisation's data mode is `sample_company` (drizzle/0095), its own fourth mode. It is never
`live`. Like every organisation, it is isolated by forced row-level security on `org_id`. Tests prove isolation both
ways for every table the build fills (tests/control/sample-company.test.ts).

**Platform console.** The live-organisation list stays live-only. Sample companies have their own section and list,
`prov_sample_companies`.

**Daily Merkle roots.** A sample company has none:

- The worker seals from `merkle_days_pending_live`, which leaves sample companies out.
- A trigger on `daily_merkle_roots` refuses a root for a sample company, whoever writes it.
- The original worker function `merkle_days_pending` leaves sample companies out as well (drizzle/0099), so a
  production rolled back to the version before this branch keeps sealing the live organisations' days.

**Signing.** Nothing is ever signed:

- Signed month-end and evidence packs come out as `…-unsigned.zip`, with `signature.json` set to UNSIGNED and the reason
  "Sample · fictional data — not signed". Their `integrity.json` holds no roots and no proofs.
- Approval statements are unsigned, and a trigger refuses a signature on one.
- A shareable payment proof is refused.

**Exports.** Every export file name carries the slug `sample-fictional-<code>`. The headers and manifests carry the label
"Sample · fictional data". A live organisation's exports read only its own rows.

**Chain data.** The sample's chain transfers are served by a sample-only chain source (`src/server/sample-company/chain.ts`):

- It is chosen only when the data mode **read from the database** is `sample_company`.
- It refuses every other organisation.
- Its evidence is labelled "Sample chain data (fictional), not chain-verified".
- It contains no recorded-chain test marker. `verifyClientFromEnv` is unchanged for every other organisation.

**No provider, no uploads.** A sample company is never linked to a provider. Uploads, ledger connections and the
provider API stay refused, as for any non-live organisation.

**Trade screens.** They are shown in a sample company even with `CLEARLINE_TRADE_FINANCE` off. This depends on the
data mode read from the database, and applies only to members who can see the whole organisation.

## Production build

The app reads only the committed pack in `src/lib/clearline/sample/pack/`:

- It is generated by `scripts/sample/make-sample-pack.ts`. Use `--check` to compare it with what is committed.
- `tests/sample-pack.test.ts` regenerates the pack and compares it with the committed one.
- The pack contains none of the build-gate markers.

`src/lib/clearline/demo/world.ts` and `src/server/demo-seed.ts` are never imported by the app, so
`npm run build:prod-check` stays clean.

## Environment variables

- `CLEARLINE_SAMPLE_STEP_BUDGET_MS` is optional, with a default of 3000. A build step stops starting new units after
  this many milliseconds.
- `CLEARLINE_PLATFORM_CONSOLE=1` and `DATABASE_PROVISIONING_URL` are the console's existing requirements.

With the console off, nothing changes.

## Database (drizzle/0098, additive)

- **`sample_companies`.** Holds the code, the creator, progress and retirement. Members can read only their own row,
  and no login can write it directly.
- **`is_sample_company(uuid)`.** Tells whether an organisation is a sample company.
- **Triggers.** No daily root, and no signed statement, for a sample company.
- **`merkle_days_pending_live`.** The worker's list of days to seal, without sample companies.
- **`prov_sample_create`, `prov_sample_companies`, `prov_sample_people`, `prov_sample_lease` and
  `prov_sample_progress`.** Provisioning functions, platform operators only. Each one re-checks the operator.

## Screen check

Run the merchant screen check with `CLEARLINE_SAMPLE_COMPANY=1` as well as `CLEARLINE_SCREENS=1`. The suite's server
then gets the console and the provisioning login. The admin of the suite (the fictional Straits Demo Admin) becomes a
platform operator and checks two things, in both themes, at 1280 and 390 px, with axe:

- `/control/platform`, before and after it creates the sample company through the console.
- The sample company's overview, daily report, exceptions and trade screens.
