import { SSO_NOT_BUILT } from "./sign-in-facts";
/**
 * Step 10 (spec §10 screen 10, "security status (honest)"): what the Admin page says about this server's security
 * controls. Pure: each line is read from a fact the server can check right now, never assumed; the "not built yet"
 * list is fixed text kept in step with docs/SECURITY.md (tests/security-status.test.ts checks both).
 */

export interface SecurityFacts {
  /** CLEARLINE_XERO_POSTING === "1" (ledger-connect.xeroPostingEnabled). */
  xeroPosting: boolean;
  /** A KMS is configured (CLEARLINE_KMS_KEYS): wallet addresses and references are sealed per organisation. */
  fieldEncryption: boolean;
  /** CLEARLINE_UPLOAD_KEY is set: stored uploads are AES-256-GCM. */
  uploadEncryption: boolean;
  /** The pack signing key id, or null when none is configured. */
  signingKeyId: string | null;
  /** The organisation's audit chain check, or null when it was not run for this viewer. */
  auditChain: { ok: boolean; entries: number } | null;
  /** Uploaded files are deleted after this many days. */
  retentionDays: number;
}

export type SecurityState = "on" | "off" | "attention";
export interface SecurityLine { id: string; label: string; state: SecurityState; detail: string }

export const NOT_BUILT_YET: readonly string[] = [
  "End-to-end encryption: not offered. The server reads your data to match it.",
  "SOC 2 report: none. Clearline has not been audited.",
  "Uploads use one application-wide key, not a per-organisation key.",
  "Hosted key management (cloud KMS): the adapter exists; keys come from server configuration today.",
  SSO_NOT_BUILT,
];

export function securityStatus(f: SecurityFacts): SecurityLine[] {
  return [
    { id: "posting", label: "Posting to Xero", state: f.xeroPosting ? "attention" : "off",
      detail: f.xeroPosting ? "On for this server. Each post still needs an approval by an Approver." : "Off. Journals stay proposals and export files; nothing is sent to Xero." },
    { id: "field-encryption", label: "Wallet addresses and references encrypted by Clearline", state: f.fieldEncryption ? "on" : "off",
      detail: f.fieldEncryption ? "On: sealed with this organisation's own data key." : "Off on this server: stored as plain text inside the database (the database's own disk encryption still applies where the host provides it)." },
    { id: "upload-encryption", label: "Uploaded files encrypted by Clearline", state: f.uploadEncryption ? "on" : "off",
      detail: f.uploadEncryption ? "On: AES-256-GCM, tied to this organisation." : "Off on this server." },
    { id: "signing", label: "Evidence packs signed", state: f.signingKeyId ? "on" : "off",
      detail: f.signingKeyId ? `On: key ${f.signingKeyId}.` : "Off: packs and daily roots are marked UNSIGNED." },
    { id: "audit-chain", label: "Audit history chained", state: !f.auditChain ? "off" : f.auditChain.ok ? "on" : "attention",
      detail: !f.auditChain ? "Not checked for your role." : f.auditChain.ok ? `Intact: ${f.auditChain.entries} events checked.` : "Broken: see Evidence packs for where." },
    { id: "retention", label: "Uploaded files deleted", state: "on", detail: `After ${f.retentionDays} days, with proof under Settings.` },
  ];
}
