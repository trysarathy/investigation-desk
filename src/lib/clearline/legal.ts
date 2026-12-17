/**
 * v1/self-serve: the Terms of Use and Privacy Policy that self sign-up asks people to accept. Both pages are drafts,
 * pending legal review, and say so on the page. The version is stored with every acceptance (terms_acceptances,
 * drizzle/0100); change it whenever the text of either page changes, so a new acceptance can be asked for.
 */
export const TERMS_PATH = "/terms";
export const PRIVACY_PATH = "/privacy";
/** Platform plan E4: the public security page (facts, not a legal document; not part of POLICY_VERSION). */
export const SECURITY_PATH = "/security";
/** Where to report a vulnerability (the same address the Privacy Policy gives). */
export const SECURITY_CONTACT = "aashmiin@gmail.com";
/** The version of both documents, stored with each acceptance. The "-draft" suffix marks text not yet legally reviewed. */
export const POLICY_VERSION = "2026-12-05-draft";
/** The tick-box sign-up requires, word for word. */
export const TERMS_ACCEPTANCE_TEXT =
  "I agree to the Terms and Privacy Policy. This is a pilot: I will upload only sample or anonymised data until a data agreement is signed.";
