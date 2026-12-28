# Security: what is built and what is not

The Admin page shows the same status live for the running server (`src/lib/clearline/security-status.ts`; each line is read from the server's own configuration, never assumed). Every member also reads them, with the read-only design, the data Clearline holds and this SOC 2 position, on the workspace page "How Clearline handles your data" (`/control/merchant/data-security`, linked from Settings, B247). Details: `docs/security/` (ASVS L2, encryption, auditor role, uploads, threat models).

## Built
- Roles: Admin, Finance, Payment Ops, Approver, read-only Auditor; enforced by the server and by row-level security in PostgreSQL. Admins and Approvers must use a second factor.
- Four-eyes approvals; nobody approves their own request.
- Audit history chained by SHA-256 and sealed in signed daily roots (when a signing key is configured); evidence packs signed and checkable on `/verify`.
- Wallet addresses and customer references encrypted by the application with a per-organisation data key, when a key-management key is configured (`docs/security/ENCRYPTION_V1.md`).
- Uploaded files encrypted by the application (AES-256-GCM) when `CLEARLINE_UPLOAD_KEY` is set; production refuses uploads without it.
- Uploads deleted after the organisation's retention period, with proof under Settings.
- Posting to Xero off unless `CLEARLINE_XERO_POSTING=1`, and then only after an Approver's approval.

## Not built yet
- End-to-end encryption: not offered. The server reads your data to match it.
- SOC 2 report: none. Clearline has not been audited.
- Uploads use one application-wide key, not a per-organisation key.
- Hosted key management (cloud KMS): the adapter exists; keys come from server configuration today.
- Single sign-on with your company's identity provider (SAML or OIDC): not built yet. Roles belong to the membership, not to the way someone signs in, so adding it would change nobody's access.
