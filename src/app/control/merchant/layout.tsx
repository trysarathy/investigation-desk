import type { CSSProperties, ReactNode } from "react";
import { themeVars } from "@/lib/clearline/merchant/theme";
import { ROLE_LABELS } from "@/server/authz";
import { merchantPage } from "@/server/merchant-page";
import { unreadCount } from "@/server/notifications";
import { SignOutButton } from "@/components/control/forms";
import { AvatarMenu, LogoA, MenuToggle, Sidebar } from "@/components/merchant/Sidebar";
import { merchantActionsFor, merchantNavFor, sidebarSections } from "@/server/merchant-nav";
import { dataAsOf, openExceptionCount, sidebarCounts } from "@/server/merchant-ui";
import { bellOf } from "@/lib/clearline/merchant/bell";
import { IconBell } from "@/components/ui/icons";
import u from "@/components/ui/ui.module.css";
import { CommandPalette, LiveRefresh, ShortcutSheet, ThemeToggle } from "@/components/ui";
import { NavPendingFrame } from "@/components/ui/NavPending";
import { DEMO_LEAVE_PATH, isDemoVisitor } from "@/lib/clearline/public-demo";
import { selfSignupEnabled } from "@/lib/clearline/self-signup/config";
import { DataChip, PublicDemoNotice, SampleNotice } from "@/components/merchant/ui";
import { sampleStatus } from "@/server/sample-company/shell";
import { DemoBar } from "@/components/merchant/DemoBar";
import { HeaderOrgSwitcher } from "@/components/control/HeaderOrgSwitcher";
import { mfaGraceOf } from "@/server/mfa-gate";
import { topBarSyncOf } from "@/server/chain-sync-status";
import { WorkspaceNotices } from "@/components/self-serve/Workspace";
import { supportContact, workspaceNotice } from "@/server/self-serve/workspace";
import m from "@/components/merchant/merchant.module.css";
import sh from "@/components/merchant/shell.module.css";

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/** "Data as of" in the first entity's own time zone (the newest stored chain transfer: merchantShell's dataAsOf). */
function asOfLabel(iso: string, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timeZone ?? "UTC", timeZoneName: "short" }).format(new Date(iso));
  } catch {
    return `${iso.slice(0, 16).replace("T", " ")} UTC`;
  }
}

/**
 * The white-label merchant reconciliation surface. The provider's name, logo placeholder and colours come from the
 * provider organisation's theme (read through merchant_provider_theme(), never its other rows); Clearline appears
 * only in the small print. Every page carries the organisation's data label (rc7: the demo label for sample data,
 * "Your data" for a live merchant).
 */
export default async function MerchantLayout({ children }: { children: ReactNode }) {
  const { ctx, shell } = await merchantPage();
  const t = shell.theme;
  // v3 D1: muted sidebar text is the on-brand colour itself on a provider theme (a light provider colour gets dark ink)
  const vars = { ...themeVars(t), ...(t.fromProvider ? { "--side-muted": "var(--on-brand)" } : {}) } as CSSProperties;
  const nav = merchantNavFor(ctx, shell.kind, { sampleCompany: shell.dataMode === "sample_company" });
  const sample = shell.dataMode === "sample_company" ? await sampleStatus(ctx) : null;
  const demo = isDemoVisitor(ctx); // v4 P1: a visitor with no account, read only
  const unread = shell.kind === "merchant" ? await unreadCount(ctx) : 0;
  // v1/self-serve: the creator of a self-serve organisation may work for 24 hours before setting up MFA (mfa-gate.ts)
  const grace = mfaGraceOf(ctx);
  const graceHours = grace ? Math.max(1, Math.ceil((grace.getTime() - Date.now()) / 3600_000)) : 0;
  // v1/self-serve part B: suspended / inactivity notices for a self-serve workspace (null, nothing shown, for any other)
  const selfServe = await workspaceNotice(ctx);
  const all = sidebarSections(nav, shell.kind);
  // a demo visitor has no account to secure and nothing to set up
  const sections = demo ? all.map((g) => ({ ...g, items: g.items.filter((i) => i.href !== "/control/security" && i.href !== "/control/merchant/getting-started") })) : all;
  const [openEx, sized] = shell.kind === "merchant" ? await Promise.all([openExceptionCount(ctx), sidebarCounts(ctx)]) : [null, null];
  // B237 (mockup 02 sidebar): the size of each list beside its name, the same number as the list's own title
  const counts = sized ? { "/control/merchant/payments": sized.transactions, "/control/merchant/invoices": sized.invoices, "/control/merchant/wallets": sized.wallets } : undefined;
  const asOf = dataAsOf(shell.entities);
  // v4 M3a (B110): the reader's own state when it has tried a wallet here; otherwise the newest stored transfer
  const sync = shell.kind === "merchant" ? await topBarSyncOf(ctx) : null;
  const bell = shell.kind === "merchant" ? bellOf(unread) : null;
  const label = shell.kind === "provider" ? "Provider console" : "Merchant reconciliation";
  const brand = t.fromProvider
    ? <><span className={sh.logoChip} role="img" aria-label={t.logoAlt} data-testid="brand-logo">{t.logoText}</span><p className={sh.wordmark} data-testid="brand-name">{t.name}</p></>
    : <><span role="img" aria-label={t.logoAlt} data-testid="brand-logo"><LogoA className={sh.mark} /></span><p className={sh.wordmark} data-testid="brand-name">{t.name}</p></>;
  return (
    <div className={`${m.mroot} ${sh.shell}`} style={vars}>
      <a className={m.skip} href="#main">Skip to content</a>
      <header className={`${m.brandBar} ${sh.topbar}`}>
        <div className={sh.brand}>{brand}</div>
        <div className={sh.topLeft}>
          <MenuToggle />
          <HeaderOrgSwitcher who={ctx} currentSlug={ctx.orgSlug} />
          {/* v4: every workspace that is not the merchant's own data says so next to its name (the strip below says what it is) */}
          {shell.dataMode !== "live" ? <span className={sh.wsTag} data-testid="workspace-sample-tag">Sample data</span> : null}
          <p className={sh.orgName} data-testid="org-name">{shell.kind === "provider" ? "Provider console" : `Merchant reconciliation · ${ctx.orgName}`}</p>
          {shell.kind === "merchant" ? <CommandPalette pages={nav} actions={merchantActionsFor(ctx, nav)} searchUrl="/api/control/merchant/search" buttonClassName={m.brandButton} /> : <CommandPalette pages={nav} buttonClassName={m.brandButton} />}
        </div>
        <div className={sh.topRight}>
          {shell.kind === "merchant" ? <p className={sh.fresh} data-testid="data-as-of">{sync ? <a className={sh.syncLink} href="/control/merchant/wallets" data-testid="sync-status" data-tone={sync.tone}><span className={sync.tone === "ok" ? sh.dot : sync.tone === "warn" ? `${sh.dot} ${sh.dotWarn}` : `${sh.dot} ${sh.dotNone}`} aria-hidden="true" />{sync.text}</a> : <><span className={asOf ? sh.dot : `${sh.dot} ${sh.dotNone}`} aria-hidden="true" />{asOf ? <>Data as of <time dateTime={asOf}>{asOfLabel(asOf, shell.entities[0]?.timezone)}</time></> : "No data loaded yet"}</>}</p> : null}
          <span className={sh.hideSmall}><LiveRefresh /></span>
          {bell ? <a className={`${u.iconButton} ${m.brandIcon} ${sh.bell}`} href="/control/merchant/notifications" aria-label={bell.label} title={bell.label} data-testid="top-bell"><IconBell size={16} />{bell.badge ? <span className={sh.bellBadge} aria-hidden="true" data-testid="top-bell-count">{bell.badge}</span> : null}</a> : null}
          <ThemeToggle className={m.brandIcon} />
          <AvatarMenu initials={initialsOf(ctx.name)}>
            <p className={sh.menuRow} data-testid="signed-in-as">Signed in as <strong>{ctx.name}</strong> ({ctx.email}) · {ROLE_LABELS[ctx.role]}{ctx.entityScope !== null ? <span data-testid="entity-scope"> for {ctx.entityScope.length ? ctx.entityScope.join(", ") : "no entity"} only</span> : null}</p>
            {shell.kind === "merchant" ? <p className={sh.menuRow}><a href="/control/merchant/notifications" data-testid="bell">Notifications <span className={sh.menuCount}>{unread}</span><span className={sh.srOnly}> unread</span></a></p> : null}
            {demo ? <p className={sh.menuRow}><a href={DEMO_LEAVE_PATH}>Leave the demo</a></p> : <>
              <p className={sh.menuRow}><a href="/control/security">Security</a></p>
              <p className={sh.menuRow}><SignOutButton /></p>
            </>}
          </AvatarMenu>
        </div>
      </header>
      <Sidebar sections={sections} label={label} badges={openEx ? { "/control/merchant/exceptions": openEx } : undefined} counts={counts} />
      <div className={sh.column}>
      <aside className={m.demo} aria-label="Data notice">{demo ? <PublicDemoNotice signUp={selfSignupEnabled()} /> : <><DataChip label={shell.label} />{sample ? <SampleNotice status={sample} /> : null}</>}<DemoBar dataMode={shell.dataMode} who={{ userId: ctx.userId, name: ctx.name, email: ctx.email }} /></aside>
      {grace ? (
        <aside className={m.grace} aria-label="Two-factor sign-in" data-testid="mfa-grace">
          <p className={m.graceInner}>Set up two-factor sign-in (a passkey or an authenticator app) within {graceHours === 1 ? "the next hour" : `${graceHours} hours`}. After that, Clearline asks for it before you can continue. <a href="/control/security">Set up now</a></p>
        </aside>
      ) : null}
      <main className={m.mmain} id="main"><WorkspaceNotices notice={selfServe} contact={supportContact()} /><NavPendingFrame>{children}</NavPendingFrame></main>
      <ShortcutSheet />
      <footer className={m.mfooter}>
        <p>Read-only reconciliation: nothing here moves money or tokens. Provider statuses are claims, not proof{shell.dataMode === "demo" ? "; imported bank statements are not bank-authenticated; chain data in this demo build is recorded (fictional)" : shell.dataMode === "sample_company" ? "; this is a fictional sample company: its chain data is fictional sample data, not chain-verified, and its packs are never signed" : shell.dataMode === "live" ? "; imported bank statements are not bank-authenticated" : "; chain data in this pilot is a recorded fixture"}. {shell.label}.</p>
        <p className={m.powered}>powered by Clearline</p>
      </footer>
      </div>
    </div>
  );
}
