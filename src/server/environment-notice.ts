/**
 * The environment notice of a Control deployment, decided in one place.
 *
 * A live pilot (production, app.clearlineconnect.org) sets CLEARLINE_PILOT_BANNER: the banner above every Control screen
 * shows that text, and nothing anywhere claims the deployment is staging or that its data is fictional, because real
 * organisations sign in there.
 *
 * Any other deployment (private staging, the demo, sample and customer-preview deployments, local and test servers)
 * sets no pilot banner. It shows the staging banner, and the sign-in page adds the line that everything there is
 * fictional.
 */
type Env = Record<string, string | undefined>;

export const STAGING_LABEL = "PRIVATE STAGING — FICTIONAL DATA (no real payments)";
export const FICTIONAL_DEPLOYMENT_NOTE = "Private staging. Every organisation, person and payment here is fictional.";

/** The pilot banner of a live deployment, or null on a staging, demo or sample deployment. */
export function pilotBanner(env: Env = process.env): string | null {
  return env.CLEARLINE_PILOT_BANNER?.trim() || null;
}

/** True only where the deployment's data is fictional (no pilot banner): staging, demo and sample deployments. */
export function fictionalDeployment(env: Env = process.env): boolean {
  return pilotBanner(env) === null;
}

/** The text of the banner above every Control screen. */
export function environmentLabel(env: Env = process.env): string {
  return pilotBanner(env) ?? STAGING_LABEL;
}

/** The page description (meta tag) of every Control page. */
export function controlDescription(env: Env = process.env): string {
  return fictionalDeployment(env)
    ? "Clearline Control private staging. Fictional data; no real payments."
    : "Clearline Control: stablecoin payment reconciliation (pilot).";
}
