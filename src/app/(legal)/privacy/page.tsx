import type { Metadata } from "next";
import { POLICY_VERSION, TERMS_PATH } from "@/lib/clearline/legal";
import { DRAFT_LABEL, LegalDocument, ToComplete } from "@/components/legal/LegalDocument";

// Public page (no session, no database); rendered per request so the CSP nonce and the theme cookie apply.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `Privacy Policy (${DRAFT_LABEL}) · Clearline`,
  description: `Clearline Privacy Policy, version ${POLICY_VERSION}. ${DRAFT_LABEL}: not final.`,
  robots: { index: false, follow: false },
};

/**
 * v1/self-serve part 4: the Privacy Policy, in plain English. A DRAFT pending legal review. Its facts come from the
 * repository (docs/privacy/RECORDS_OF_PROCESSING.md, docs/email-access/SETUP_GUIDE.md, src/server/db/neon-logins.ts);
 * docs/self-serve/LEGAL_PAGES.md lists what must be checked before it is final. Change POLICY_VERSION when it changes.
 */
export default function PrivacyPage() {
  return (
    <LegalDocument title="Privacy Policy" other="terms">
      <p>This policy explains what personal data Clearline keeps, why, where it is processed, how long it is kept and what
        you can ask us to do. It goes with the <a href={TERMS_PATH}>Terms of Use (draft)</a>.</p>

      <h2>1. Who is responsible</h2>
      <p><ToComplete>legal entity name</ToComplete>, <ToComplete>registered address</ToComplete>. Contact for anything about your
        data: <a href="mailto:aashmiin@gmail.com">aashmiin@gmail.com</a>.</p>

      <h2>2. A pilot: sample or anonymised data only</h2>
      <p>Clearline is a pilot. Until a data agreement is signed with your organisation, upload only sample or anonymised
        data, never real personal data about your customers. The rest of this policy covers the data we need to run your
        account and workspace.</p>

      <h2>3. What we collect</h2>
      <ul>
        <li><strong>Your account:</strong> your name and email address, your role, and the organisations you belong to.</li>
        <li><strong>Your organisation:</strong> its name, country, base currency and settings, and who you invited.</li>
        <li><strong>What you upload:</strong> the files and records you add (for example settlement reports, bank
          statements and invoice lists) and the results Clearline works out from them.</li>
        <li><strong>Sign-in and audit logs:</strong> when you signed in, your sessions (including IP address and browser
          type), and a record of the actions taken in your workspace, such as approvals.</li>
        <li><strong>Security data:</strong> your password (stored only as a hash), your authenticator app setting and
          recovery codes, your passkeys (public keys only), and short-lived traces of failed sign-ins.</li>
        <li><strong>Your acceptance of these terms:</strong> which version you accepted and when.</li>
      </ul>

      <h2>4. Why we use it</h2>
      <ul>
        <li>To give you an account, let you sign in securely and keep other people out.</li>
        <li>To run reconciliation for your organisation and show you the results.</li>
        <li>To keep an audit trail, so that every approval and change can be checked later.</li>
        <li>To send you service emails, such as sign-in codes, invitations and inactivity warnings.</li>
        <li>To fix problems and keep the pilot safe.</li>
      </ul>
      <p>We do not sell personal data, use it for advertising, or send it to AI model providers.</p>

      <h2>5. Where it is processed</h2>
      <p>We use these service providers to run Clearline:</p>
      <ul>
        <li><strong>Vercel</strong>: hosts the Clearline application.</li>
        <li><strong>Neon</strong>: hosts the Clearline database, where your account, workspace, records and uploaded
          files are kept. Region: Singapore (AWS ap-southeast-1, through Neon).</li>
        <li><strong>Resend</strong>: delivers our emails (sign-in codes, invitations, warnings), only where email sending
          is switched on.</li>
        <li><strong>Google</strong>: only if you choose “Sign in with Google”; Google then tells us your name and email
          address.</li>
        <li><strong>Cloudflare Turnstile</strong>: only where the bot check on the sign-up page is switched on; it checks
          that the sign-up comes from a person, using information about your browser and connection.</li>
      </ul>
      <p>These providers may process data outside your country. <ToComplete>transfer safeguards, after legal review</ToComplete></p>

      <h2>6. How long we keep it</h2>
      <ul>
        <li>Uploaded files and the data worked out only from them: 90 days by default, or the period your organisation’s
          Admin sets.</li>
        <li>Sessions: until they expire or you sign out. Failed sign-in traces: about a day.</li>
        <li>Your account and workspace: until you ask us to delete them, or until an inactive self-serve workspace is
          cleaned up: after 30 days without a sign-in we warn the owner by email, and after 45 days without a sign-in we
          delete the workspace and its data.</li>
        <li>Audit records: <ToComplete>retention period, after legal review</ToComplete>. When a workspace is deleted we keep
          only a minimal audit record (no names, email addresses or free text) showing what happened and when.</li>
      </ul>

      <h2>7. Your rights</h2>
      <p>You can ask us to:</p>
      <ul>
        <li>tell you what personal data we hold about you and give you a copy;</li>
        <li>correct it if it is wrong;</li>
        <li>delete your account, or your organisation’s workspace and its data;</li>
        <li>stop using your data for a purpose you object to.</li>
      </ul>
      <p>To do any of these, email <a href="mailto:aashmiin@gmail.com">aashmiin@gmail.com</a> from the address on your account. We will reply
        within <ToComplete>response time</ToComplete>. If someone else’s organisation uploaded data about you, we will pass
        your request to them. You can also complain to your local data protection authority.</p>

      <h2>8. Security</h2>
      <p>Each organisation’s data is kept apart in the database, uploaded files are encrypted, and Admins and Approvers
        must use a second factor. No system is perfectly secure; if a breach affects you, we will tell you.</p>

      <h2>9. Changes</h2>
      <p>We may update this policy. The version and date are shown at the top of this page. If a change matters, we will
        ask you to accept the new version before you continue.</p>
    </LegalDocument>
  );
}
