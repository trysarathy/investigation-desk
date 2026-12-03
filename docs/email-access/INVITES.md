# Inviting a person to several organisations (v1/email-access part C)

One invitation can add one person to several organisations, with a role in each. It is sent as **one** email (or,
when this deployment sends no email, shown to you as **one** link to pass on). After accepting, a person who belongs
to a sample company and a live organisation lands in the sample company first, with a note pointing to the live one.
Anyone in more than one organisation gets an organisation switcher in the header.

## Who can do it

- **The platform operator**, from the platform console (`/control/platform`). The console exists only when the
  deployment sets `CLEARLINE_PLATFORM_CONSOLE=1`, and only for a person granted with
  `npm run control:admin -- grant-platform-operator <email>`. Everyone else gets the not-found page.
- An organisation's **Admin** keeps inviting people to their own organisation only, from the members page
  (`/control/merchant/admin`), exactly as before.

## What the operator clicks

1. Open **Platform console** → section **Invite a person**.
2. Type the person's **email**.
3. In the list of organisations (sample companies first, then live organisations), **tick** each organisation the
   person should join and choose the **role** there:
   - a merchant or sample company: Admin, Payment Operations, Finance, Approver or **Viewer** (the default);
   - a payment provider: Provider Admin or **Provider Ops** (the default; a provider has no Viewer role).
4. Click **Send invitation**.
   - With email configured: "Invitation sent: …". The person gets one email that names every organisation and role.
   - Without email: the one-time link is shown **once**. Copy it and send it to the person yourself. Only its
     SHA-256 is stored; it works once and expires after 72 hours (the database caps it at 7 days).

The whole invitation is refused (nothing is created) if any ticked organisation or role is not valid, or if the person
is already a member of a ticked organisation ("untick it"). An earlier pending invitation of the same person to the
same organisation stops working.

Each organisation still gets its **own** pending invitation: its Admin sees it on the members page and can revoke it
there, and each organisation's audit log records "invitation created" (by the operator) and, later, "invitation
accepted" (by the person).

## What the invitee sees

1. **The email** ("You are invited to 2 organisations on Clearline"), listing for example:
   - Sample company (fictional) as Viewer (a sample company: fictional data)
   - Clearline as Viewer

   and the link. (The founder's live organisation is called "Clearline" in the examples.)
2. **The invitation page** (`/control/invite#token=…`): name and password (left empty by someone who already has a
   Clearline account), then **Accept invitation**. The page confirms and lists every organisation joined with the role.
   A link that was used, revoked, replaced or has expired gets the same neutral message as an unknown one.
3. **Sign in.** With no organisation selected yet, a person in a sample company and a live organisation lands in the
   sample company's overview (`/control/merchant`), which shows the note:

   > You're viewing sample data. Switch to Clearline for the live workspace.

   with a **Switch to Clearline** button. The note shows on the sample company's overview whenever the person also
   has a live organisation.
4. **The organisation switcher** in the header (merchant workspace, Control pages, platform console), shown only to
   someone in more than one organisation: a list of the organisations (a sample company is suffixed "· Sample", the
   current one is marked "(current)") and a **Switch** button. Switching opens that organisation's home (a merchant's
   overview, a provider's console). The selection is a cookie that only chooses among the person's own memberships;
   every request checks it again.

A person who signs in another way later (passwordless sign-in, part A) with pending invitations gets the same
memberships: each organisation's row is an ordinary pending invitation.

## How it is built (for reviewers)

- Migration `drizzle/0097_invitation_batches.sql` (additive): table `org_invitation_batches` (token SHA-256, creator,
  expiry ≤ 7 days; no organisation, no email; RLS enabled and forced, no policy, no grant: reachable only through
  the functions below) and the nullable column `org_invitations.batch_id`.
  - `prov_platform_invite_targets()`, `prov_platform_invite_person(email, [{org_id, role}], token_sha256, expires_at)`
    and `prov_accept_invitation_batch(token_sha256, user_id, name, password_hash)`, SECURITY DEFINER, EXECUTE for
    `clearline_provisioning` only; they re-check the operator, each organisation (live or sample company), each role
    for its kind, and audit in each organisation. `prov_accept_invitation` is unchanged.
  - A row's own `token_sha256` is derived (`sha256('batch:' || batch_sha || ':' || org_id)`), so a batch row is never
    accepted on its own through the single-invitation path.
  - A batch has no status of its own: it is used up when none of its rows is pending.
- Server: `src/server/onboarding/batch.ts`; API `POST /api/control/platform/invitations`; the acceptance API
  (`/api/control/invitations/accept`) tries a single invitation, then a batch.
- Landing: `src/app/control/home/route.ts` (no organisation cookie → the sample company when the person also has a
  live organisation); the decisions are pure functions in `src/lib/clearline/sample/orgs.ts`.
- Switcher and note: `src/components/control/OrgSwitchMenu.tsx`, `HeaderOrgSwitcher.tsx`,
  `src/components/merchant/SampleNote.tsx`.
- Tests: `tests/control/invitation-batches.test.ts`, `tests/email-access/orgs-switch.test.ts`,
  `tests/e2e-merchant/org-switch.spec.ts` (and the screen check's sample-company state).

## Invitations and a reset sample company (drizzle/0099)
When the platform operator resets the sample company, the old one is retired. From then on it is left out of the
"Invite a person" list, no new invitation to it can be written, and any invitation to it that was still waiting is
revoked (audited in the old company). People who had already accepted are moved to the new sample company with the
same role. Anyone whose invitation was revoked this way is simply invited again.
