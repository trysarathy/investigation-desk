import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { currentPrincipal } from "@/server/auth";
import { AccessDenied } from "@/server/tenant";
import { platformOrgs, type PlatformOrg } from "@/server/onboarding/platform";
import { SignOutButton } from "@/components/control/forms";
import { JsonForm } from "@/components/onboarding/forms";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import { ProductMark } from "@/components/control/member-status";
import { OrgsTable } from "@/components/merchant/admin-tables";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { when } from "@/components/control/ui";
import { HeaderOrgSwitcher } from "@/components/control/HeaderOrgSwitcher";
import { ORG_COOKIE } from "@/server/control-http";
import { PlatformInvitePerson } from "@/components/onboarding/PlatformInvitePerson";
import { sampleCompanies, sampleFailures } from "@/server/sample-company/platform";
import { sampleFailureText, sampleFromOlderPack } from "@/lib/clearline/sample/units";
import { SampleCompanySection } from "@/components/platform/SampleCompanySection";
import { SignupsSection } from "@/components/platform/SignupsSection";
import { selfServeDaily, selfSignupEnabled, signupsSectionShown } from "@/server/self-serve/platform";

export const metadata: Metadata = { title: "Platform console" };

/**
 * v1 phase 1.1: the PLATFORM CONSOLE. Exists only with CLEARLINE_PLATFORM_CONSOLE=1, and only for a platform
 * operator (granted with the admin CLI); anyone else gets the not-found page. Creates an empty live organisation and
 * invites its first admin; shows ids, names and counts only.
 */
export default async function PlatformPage() {
  const p = await currentPrincipal(await headers());
  if (!p) redirect("/control/sign-in");
  let orgs: PlatformOrg[];
  try { orgs = await platformOrgs(p); } catch (e) { if (e instanceof AccessDenied) notFound(); throw e; }
  // v1/self-serve part B: the Sign-ups section (only with self sign-up on or any self-serve organisation); a deleted
  // self-serve organisation leaves the console's other lists
  const signups = await signupsSectionShown(p);
  const daily = signups.shown ? await selfServeDaily(p, 30) : [];
  const deleted = new Set(signups.orgs.filter((o) => o.deletedAt).map((o) => o.orgId));
  if (deleted.size) orgs = orgs.filter((o) => !deleted.has(o.id));
  // v1/email-access part B: sample companies have their own section (the live list stays live-only)
  const failures = new Map((await sampleFailures(p)).map((f) => [f.orgId, f]));
  const samples = (await sampleCompanies(p)).map((c) => ({ orgId: c.orgId, name: c.name, slug: c.slug, createdAt: c.createdAt, unitsDone: c.unitsDone, unitsTotal: c.unitsTotal,
    progress: c.progress, finished: c.finishedAt !== null, retired: c.retiredAt !== null, replaces: c.replaces, realMembers: c.realMembers,
    // v4 P0: a company from an older sample pack says so before any step is tried; any other stop says which check failed
    stopped: c.finishedAt ? null : sampleFromOlderPack(c.unitsTotal) ? sampleFailureText(c.unitsDone, "SAMPLE_OLD_PACK", c.unitsTotal)
      : failures.has(c.orgId) ? `${sampleFailureText(c.unitsDone, failures.get(c.orgId)!.code, c.unitsTotal)} Failed ${failures.get(c.orgId)!.failures} time(s); next automatic try ${failures.get(c.orgId)!.nextAttemptAt ?? "soon"}.` : null }));
  const providers = orgs.filter((o) => o.kind === "provider");
  const unfinished = orgs.filter((o) => o.kind !== "provider" && !o.setupFinished).length;
  return (
    <>
      <header className={x.bar}>
        <div className={x.barInner}>
          <div className={x.barLeft}>
            <ProductMark className={x.mark} />
            <p className={x.product}><span>Clearline Control<span className={x.barSub}>Platform console</span></span></p>
          </div>
          <div className={x.barRight}>
            <HeaderOrgSwitcher who={p} currentSlug={(await cookies()).get(ORG_COOKIE)?.value ?? null} />
            <ThemeToggle />
            <p data-testid="signed-in-as">Signed in as <strong>{p.name}</strong> (<span className={x.mono}>{p.email}</span>) · Platform operator · <SignOutButton /></p>
          </div>
        </div>
      </header>
      <main className={x.page} id="main">
        <div className={x.head}>
          <div className={x.headText}>
            <h1 className={s.title}>Platform console</h1>
            <p>Create a merchant or provider organisation and invite its first admin. The organisation starts empty (&ldquo;Your data&rdquo;); its admin completes setup. You see no organisation&rsquo;s data.</p>
          </div>
        </div>

        <div className={x.grid2}>
          <section className={x.section} aria-labelledby="create-h">
            <div className={x.sectionHead}><h2 id="create-h">New organisation</h2></div>
            <div className={x.card}>
              <p className={x.note}>The first admin&rsquo;s invitation is emailed when this deployment sends email; either way its one-time link is shown to you once, right after you submit (with no email provider, copy it and send it to them yourself). It works once and expires after 72 hours.</p>
              <JsonForm flashKey="platform:create" url="/api/control/platform/organizations" submit="Create and send invitation"
                success="Created. The invitation email is on its way to the first admin."
                fields={[
                  { name: "kind", label: "Kind", type: "select", required: true, options: [{ value: "merchant", label: "Merchant" }, { value: "provider", label: "Payment provider" }] },
                  { name: "name", label: "Organisation name", required: true, maxLength: 200 },
                  { name: "slug", label: "Code (slug)", required: true, maxLength: 63, hint: "2–63 lower-case letters, digits or dashes, e.g. acme-sg. It never changes." },
                  { name: "timezone", label: "Time zone", required: true, defaultValue: "Asia/Singapore", hint: "An IANA time zone, e.g. Asia/Singapore, Asia/Dubai, UTC." },
                  { name: "providerSlug", label: "Served by provider (merchants only)", type: "select", options: [{ value: "", label: "No provider" }, ...providers.map((o) => ({ value: o.slug, label: `${o.name} (${o.slug})` }))] },
                  { name: "adminEmail", label: "First admin's email", type: "email", required: true, maxLength: 254 },
                ]} />
            </div>
          </section>

          {orgs.some((o) => o.admins === 0) ? (
            <section className={x.section} aria-labelledby="reinvite-h">
              <div className={x.sectionHead}><h2 id="reinvite-h">Invite a first admin again</h2></div>
              <div className={x.card}>
                <p className={x.note}>For an organisation with no admin yet (e.g. the invitation expired). The earlier pending invitation stops working.</p>
                <JsonForm flashKey="platform:reinvite" url="/api/control/platform/organizations/reinvite" submit="Send a new invitation" variant="secondary"
                  success="A new invitation email is on its way."
                  fields={[
                    { name: "orgId", label: "Organisation", type: "select", required: true, options: orgs.filter((o) => o.admins === 0).map((o) => ({ value: o.id, label: `${o.name} (${o.slug})` })) },
                    { name: "adminEmail", label: "New first admin's email", type: "email", required: true, maxLength: 254 },
                  ]} />
              </div>
            </section>
          ) : null}
        </div>

        <PlatformInvitePerson who={p} exclude={[...deleted]} />

        <section className={x.section} aria-labelledby="orgs-h">
          <div className={x.sectionHead}>
            <h2 id="orgs-h">Live organisations <span className={x.count}>({orgs.length})</span></h2>
            <p>{unfinished} merchant{unfinished === 1 ? "" : "s"} with setup not finished.</p>
          </div>
          <OrgsTable rows={orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug, kind: o.kind === "provider" ? "Provider" : "Merchant", created: when(o.createdAt), admins: o.admins, pending: o.pendingInvitations, setup: o.kind === "provider" ? "—" : o.setupFinished ? "Finished" : "Not finished" }))} />
        </section>

        <SampleCompanySection companies={samples} />

        {signups.shown ? <SignupsSection rows={signups.orgs} daily={daily} signupOn={selfSignupEnabled()} /> : null}
      </main>
    </>
  );
}
