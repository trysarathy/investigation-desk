import type { Metadata } from "next";
import { POLICY_VERSION, PRIVACY_PATH } from "@/lib/clearline/legal";
import { DRAFT_LABEL, LegalDocument, ToComplete } from "@/components/legal/LegalDocument";

// Public page (no session, no database); rendered per request so the CSP nonce and the theme cookie apply.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `Terms of Use (${DRAFT_LABEL}) · Clearline`,
  description: `Clearline Terms of Use, version ${POLICY_VERSION}. ${DRAFT_LABEL}: not final.`,
  robots: { index: false, follow: false },
};

/**
 * v1/self-serve part 4: the Terms of Use, in plain English. A DRAFT pending legal review (docs/self-serve/LEGAL_PAGES.md).
 * Change POLICY_VERSION (src/lib/clearline/legal.ts) whenever this text changes.
 */
export default function TermsPage() {
  return (
    <LegalDocument title="Terms of Use" other="privacy">
      <p>These terms explain the basis on which you may use Clearline. By creating an account or using Clearline you agree
        to them. Please also read the <a href={PRIVACY_PATH}>Privacy Policy (draft)</a>.</p>

      <h2>1. Who we are</h2>
      <p>Clearline is provided by <ToComplete>legal entity name</ToComplete>, <ToComplete>registered address</ToComplete> (“we”,
        “us”). You can contact us at <a href="mailto:aashmiin@gmail.com">aashmiin@gmail.com</a>.</p>

      <h2>2. Clearline is a pilot</h2>
      <p>Clearline is an early, pilot version of a reconciliation tool. It is still being built and tested. Features may
        change, stop working or be removed, and we may pause or end the pilot at any time.</p>
      <p>Clearline reads and compares records. It does not move money or tokens, and it does not give financial,
        accounting, tax or legal advice. Check anything that matters before you rely on it.</p>

      <h2>3. Use only sample or anonymised data</h2>
      <p>Until you and we have signed a data agreement, upload only sample or anonymised data: no real customer names,
        account numbers, wallet addresses linked to real people, or other personal data of real people. If you upload real
        data by mistake, tell us and we will delete it.</p>

      <h2>4. Your account</h2>
      <ul>
        <li>Give accurate details and keep your sign-in details, second factor and passkeys to yourself.</li>
        <li>You are responsible for what happens under your account and in the workspace you create, including the people
          you invite.</li>
        <li>Tell us straight away if you think someone else has used your account.</li>
      </ul>

      <h2>5. Fair use</h2>
      <p>Do not use Clearline to break the law, to upload anything you have no right to share, to try to reach other
        organisations’ data, to test our security without our written permission, or to overload the service. Pilot
        workspaces have limits (for example on file size, number of records and members); we may change them.</p>

      <h2>6. Your data</h2>
      <p>The data you upload stays yours. You let us store and process it only to run Clearline for you, as the Privacy
        Policy describes. You can ask us to delete your account or your workspace at any time by emailing{" "}
        <a href="mailto:aashmiin@gmail.com">aashmiin@gmail.com</a>.</p>
      <p>Self-serve workspaces that nobody signs in to are cleaned up: after 30 days without a sign-in we warn the owner by
        email, and after 45 days without a sign-in we delete the workspace and its data, keeping only a minimal audit
        record that the deletion happened.</p>

      <h2>7. No warranties</h2>
      <p>Clearline is provided “as is” and “as available”, without any promise that it is accurate, complete, uninterrupted
        or fit for a particular purpose. Results can be wrong; you remain responsible for your own records and decisions.</p>

      <h2>8. Liability</h2>
      <p>To the extent the law allows, we are not liable for any loss arising from your use of the pilot. Nothing in these
        terms limits liability that cannot be limited by law. <ToComplete>liability wording, after legal review</ToComplete></p>

      <h2>9. Suspension and ending</h2>
      <p>You can stop using Clearline at any time. We may suspend or close an account or workspace that breaks these terms
        or puts the service or other people at risk, and we may end the pilot. If we end the pilot we will try to tell you
        in advance.</p>

      <h2>10. Changes</h2>
      <p>We may update these terms. The version and date are shown at the top of this page. If a change matters, we will
        ask you to accept the new version before you continue.</p>

      <h2>11. Governing law</h2>
      <p><ToComplete>governing law and courts, after legal review</ToComplete></p>
    </LegalDocument>
  );
}
