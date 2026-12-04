import { ROLE_LABELS } from "@/server/authz";
import { defaultRoleFor, inviteTargets, rolesFor } from "@/server/onboarding/batch";
import type { Principal } from "@/server/tenant";
import x from "@/components/control/screens.module.css";
import { InvitePersonForm } from "./InvitePersonForm";

/**
 * v1/email-access part C: the platform console's "Invite a person" section (its own component, so the console's
 * other sections stay separate). Live organisations and sample companies, sample companies first.
 */
export async function PlatformInvitePerson({ who, exclude = [] }: { who: Principal; exclude?: string[] }) {
  // v1/self-serve part B: a deleted self-serve organisation is never offered (the database refuses it anyway)
  const targets = (await inviteTargets(who)).filter((t) => !exclude.includes(t.id));
  return (
    <section className={x.section} aria-labelledby="invite-person-h" data-testid="invite-person">
      <div className={x.sectionHead}><h2 id="invite-person-h">Invite a person</h2></div>
      <div className={x.card}>
        <p className={x.note}>Add one person to several organisations with one invitation: tick each organisation and choose the role there (Viewer unless you change it; a provider&rsquo;s roles for a provider). They get one email (or you get one link to pass on) naming every organisation. After accepting, a person in a sample company and a live organisation lands in the sample company first.</p>
        {targets.length === 0 ? <p className={x.note}>No live organisation or sample company yet.</p> : (
          <InvitePersonForm rows={targets.map((t) => ({ id: t.id, name: t.name, slug: t.slug, sample: t.dataMode === "sample_company",
            kindLabel: `${t.kind === "provider" ? "Payment provider" : "Merchant"}${t.dataMode === "sample_company" ? ", sample company (fictional data)" : ", live"}`,
            roles: rolesFor(t.kind).map((r) => ({ value: r, label: ROLE_LABELS[r] })), defaultRole: defaultRoleFor(t.kind) }))} />
        )}
      </div>
    </section>
  );
}
