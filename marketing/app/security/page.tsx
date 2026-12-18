import { ButtonLink, PageHero, Section } from "@/components/Shared";
import { mailto } from "@/lib/site";
import { pageMeta } from "@/lib/meta";

export const metadata = pageMeta(
  "Security",
  "What Clearline's security controls are today and what is not built yet. Clearline reads payment data only: it never holds money or keys.",
  "/security",
);

/** Kept in step with the product's docs/SECURITY.md and its Admin security status (v1/integrated). */
const BUILT: [string, string][] = [
  ["Read-only", "Clearline reads blockchain transfers, invoices and statements. It never holds money or keys, and never sends or moves funds."],
  ["Roles", "Admin, Finance, Payment Ops, Approver and a read-only Auditor, enforced by the server and by row-level security in the database. Admins and Approvers must use a second factor."],
  ["Four-eyes approvals", "Nobody approves their own request."],
  ["Audit history", "Every action is chained by SHA-256 and sealed in signed daily roots when a signing key is configured. Evidence packs are signed and can be checked independently."],
  ["Encryption by the application", "Wallet addresses and customer references are encrypted with a per-organisation data key when a key-management key is configured. Uploaded files are encrypted (AES-256-GCM); the server refuses uploads without the key."],
  ["Retention", "Uploads are deleted after the organisation's retention period, with proof of deletion."],
  ["Ledger posting", "Posting to Xero is off by default, and when switched on it happens only after an Approver approves."],
];

const NOT_BUILT: [string, string][] = [
  ["End-to-end encryption", "Not offered. The server reads your data to match it."],
  ["Independent audit report: none", "Clearline has not been audited by a third party."],
  ["Per-organisation upload keys", "Uploads use one application-wide key today."],
  ["Hosted key management", "The cloud KMS adapter exists; keys come from server configuration today."],
];

export default function Security() {
  return (
    <main id="main">
      <PageHero eyebrow="Security" title={<>What is built, <em>and what is not.</em></>}
        actions={<ButtonLink href={mailto("Security question")} main>Ask a security question</ButtonLink>}>
        <p>Clearline matches stablecoin payments to invoices. It never holds money or keys. Here is exactly what protects your data today, and the gaps we have not closed yet.</p>
      </PageHero>
      <Section tone="white">
        <h2 className="h2">Built</h2>
        <div className="list-rows prose">
          {BUILT.map(([t, d], i) => <div key={t}><span className="idx">{String(i + 1).padStart(2, "0")}</span><div><h3 className="h3">{t}</h3><p>{d}</p></div></div>)}
        </div>
        <h2 className="h2" style={{ marginTop: 40 }}>Not built yet</h2>
        <div className="list-rows prose">
          {NOT_BUILT.map(([t, d], i) => <div key={t}><span className="idx">{String(i + 1).padStart(2, "0")}</span><div><h3 className="h3">{t}</h3><p>{d}</p></div></div>)}
        </div>
      </Section>
    </main>
  );
}
