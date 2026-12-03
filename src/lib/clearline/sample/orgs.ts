/**
 * v1/email-access part C: pure decisions about a person's organisations (no I/O), shared by the server and the screens.
 *   - landingOrg: where a person lands after signing in with no organisation selected (or after accepting an invitation):
 *     the sample company when they belong to a sample company AND a live organisation, otherwise no preference.
 *   - sampleNote: the note shown in a sample company when the person also has a live organisation.
 *   - switchOptions: the header's organisation switcher (hidden with one membership).
 */
import { SAMPLE_COMPANY_MODE, sampleLandingNote } from "./labels";

export interface MyOrg { slug: string; name: string; kind: string; dataMode: string }

const byName = (a: MyOrg, b: MyOrg) => a.name.localeCompare(b.name, "en") || a.slug.localeCompare(b.slug);
const firstOf = (orgs: readonly MyOrg[], mode: string) => [...orgs].filter((o) => o.dataMode === mode).sort(byName)[0] ?? null;

/** The live organisation a sample company's note points to (the first by name), or null. */
export const liveOrgOf = (orgs: readonly MyOrg[]): MyOrg | null => firstOf(orgs, "live");

/** The slug to select when nothing is selected: the (first) sample company, when the person also has a live organisation. */
export function landingOrg(orgs: readonly MyOrg[]): string | null {
  const sample = firstOf(orgs, SAMPLE_COMPANY_MODE);
  return sample && liveOrgOf(orgs) ? sample.slug : null;
}

/** The landing note for the current organisation, or null (not a sample company, or the person has no live organisation). */
export function sampleNote(orgs: readonly MyOrg[], currentSlug: string): { text: string; liveName: string; liveSlug: string } | null {
  const cur = orgs.find((o) => o.slug === currentSlug);
  const live = liveOrgOf(orgs);
  if (!cur || cur.dataMode !== SAMPLE_COMPANY_MODE || !live) return null;
  return { text: sampleLandingNote(live.name), liveName: live.name, liveSlug: live.slug };
}

export const SAMPLE_SUFFIX = " · Sample";

export interface SwitchOption { slug: string; label: string; current: boolean }

/** The switcher's options in name order, sample companies suffixed "· Sample", the current one marked; [] with one organisation. */
export function switchOptions(orgs: readonly MyOrg[], currentSlug: string): SwitchOption[] {
  const uniq = [...new Map(orgs.map((o) => [o.slug, o])).values()];
  if (uniq.length < 2) return [];
  return uniq.sort(byName).map((o) => ({ slug: o.slug, label: `${o.name}${o.dataMode === SAMPLE_COMPANY_MODE ? SAMPLE_SUFFIX : ""}`, current: o.slug === currentSlug }));
}
