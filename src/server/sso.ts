import "server-only";

/**
 * Platform plan E3: the shape single sign-on (SAML 2.0 or OpenID Connect) takes when an organisation needs it, so it
 * can be added without changing the session code. NOTHING IS CONFIGURED: no provider is registered, no route calls
 * this, and sign-in stays password + second factor, an email code, or Google (src/server/auth.ts).
 *
 * An SSO provider only proves who someone is. Everything after that is Clearline's existing path: the verified email
 * must belong to an existing member (accounts are never created from an SSO answer), the session is Clearline's own
 * database session (HttpOnly, SameSite=Strict, 8-hour absolute lifetime), and Admins and Approvers still need
 * Clearline's own second factor unless an organisation's policy later says otherwise.
 */
export interface SsoIdentity {
  /** The identity provider's stable subject for the person (never an email alone). */
  subject: string;
  /** Verified by the identity provider; Clearline matches it to an existing member, case-insensitively. */
  email: string;
  emailVerified: boolean;
  /** The provider's own authentication time (UTC), for step-up decisions. */
  authenticatedAt: Date;
}

export interface SsoProvider {
  readonly protocol: "saml" | "oidc";
  /** The organisation this provider signs in for: an SSO provider never spans organisations. */
  readonly orgId: string;
  readonly displayName: string;
  /** Where to send the browser to sign in, with a single-use state bound to that browser. */
  startUrl(input: { state: string; redirectUri: string }): string;
  /** Check the provider's answer (signature, audience, issuer, expiry, state) and return who it vouches for. */
  verifyCallback(input: { query: URLSearchParams; body: string | null; expectedState: string }): Promise<SsoIdentity>;
}

/** The SSO providers configured for an organisation. None in this build. */
export function ssoProvidersFor(_orgId: string): readonly SsoProvider[] {
  return [];
}
