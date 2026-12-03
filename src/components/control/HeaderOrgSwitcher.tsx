import { myOrgs } from "@/server/my-orgs";
import type { Principal } from "@/server/tenant";
import { sampleNote, switchOptions } from "@/lib/clearline/sample/orgs";
import { OrgSwitchMenu } from "./OrgSwitchMenu";
import { SampleNote } from "@/components/merchant/SampleNote";

/** v1/email-access part C: the header's organisation switcher, only when the person has more than one active membership. */
export async function HeaderOrgSwitcher({ who, currentSlug }: { who: Principal; currentSlug: string | null }) {
  const opts = switchOptions(await myOrgs(who), currentSlug ?? "");
  return opts.length ? <OrgSwitchMenu options={opts} /> : null;
}

/** v1/email-access part C: the sample company's landing note, when the current organisation is a sample company and the person has a live one. */
export async function SampleLandingNote({ who, currentSlug }: { who: Principal; currentSlug: string }) {
  const n = sampleNote(await myOrgs(who), currentSlug);
  return n ? <SampleNote text={n.text} liveName={n.liveName} liveSlug={n.liveSlug} /> : null;
}
