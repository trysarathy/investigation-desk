import type { CSSProperties, ReactNode } from "react";
import { themeVars } from "@/lib/clearline/merchant/theme";
import { ROLE_LABELS } from "@/server/authz";
import { merchantPage } from "@/server/merchant-page";
import { unreadCount } from "@/server/notifications";
import { OrphanFlash, SignOutButton } from "@/components/control/forms";
import { MerchantNav } from "@/components/merchant/Nav";
import { merchantActionsFor, merchantNavFor } from "@/server/merchant-nav";
import { CommandPalette, LiveRefresh, ShortcutSheet, ThemeToggle, Toaster } from "@/components/ui";
import { NavPendingFrame } from "@/components/ui/NavPending";
import { DataChip, SampleNotice } from "@/components/merchant/ui";
import { sampleStatus } from "@/server/sample-company/shell";
import { DemoBar } from "@/components/merchant/DemoBar";
import { HeaderOrgSwitcher } from "@/components/control/HeaderOrgSwitcher";
import { mfaGraceOf } from "@/server/mfa-gate";
import { WorkspaceNotices } from "@/components/self-serve/Workspace";
import { supportContact, workspaceNotice } from "@/server/self-serve/workspace";
import m from "@/components/merchant/merchant.module.css";

/**
 * The white-label merchant reconciliation surface. The provider's name, logo placeholder and colours come from the
 * provider organisation's theme (read through merchant_provider_theme(), never its other rows); Clearline appears
 * only in the small print. Every page carries the organisation's data label (rc7: the demo label for sample data,
 * "Your data" for a live merchant).
 */
export default async function MerchantLayout({ children }: { children: ReactNode }) {
  const { ctx, shell } = await merchantPage();
  const t = shell.theme;
  const vars = themeVars(t) as CSSProperties;
  const nav = merchantNavFor(ctx, shell.kind, { sampleCompany: shell.dataMode === "sample_company" });
  const sample = shell.dataMode === "sample_company" ? await sampleStatus(ctx) : null;
  const unread = shell.kind === "merchant" ? await unreadCount(ctx) : 0;
  // v1/self-serve: the creator of a self-serve organisation may work for 24 hours before setting up MFA (mfa-gate.ts)
  const grace = mfaGraceOf(ctx);
  const graceHours = grace ? Math.max(1, Math.ceil((grace.getTime() - Date.now()) / 3600_000)) : 0;
  // v1/self-serve part B: suspended / inactivity notices for a self-serve workspace (null, nothing shown, for any other)
  const selfServe = await workspaceNotice(ctx);
  return (
    <div className={m.mroot} style={vars}>
      <a className={m.skip} href="#main">Skip to content</a>
      <header className={m.brandBar}>
        <div className={m.brandInner}>
          <div className={m.brandLeft}>
            <span className={m.logo} role="img" aria-label={t.logoAlt} data-testid="brand-logo">{t.logoText}</span>
            <div>
              <p className={m.brandName} data-testid="brand-name">{t.name}</p>
              <p className={m.brandSub} data-testid="org-name">{shell.kind === "provider" ? "Provider console" : `Merchant reconciliation · ${ctx.orgName}`}</p>
            </div>
          </div>
          <div className={m.brandTools}>
            <HeaderOrgSwitcher who={ctx} currentSlug={ctx.orgSlug} />
            {shell.kind === "merchant" ? <CommandPalette pages={nav} actions={merchantActionsFor(ctx, nav)} searchUrl="/api/control/merchant/search" buttonClassName={m.brandButton} /> : <CommandPalette pages={nav} buttonClassName={m.brandButton} />}
            <LiveRefresh />
            <ThemeToggle className={m.brandIcon} />
          </div>
          <p className={m.brandWho} data-testid="signed-in-as">Signed in as <strong>{ctx.name}</strong> ({ctx.email}) · {ROLE_LABELS[ctx.role]}{ctx.entityScope !== null ? <span data-testid="entity-scope"> for {ctx.entityScope.length ? ctx.entityScope.join(", ") : "no entity"} only</span> : null} · {shell.kind === "merchant" ? <><a className={m.bell} href="/control/merchant/notifications" data-testid="bell">Notifications <span className={m.bellCount}>{unread}</span><span className={m.srOnly}> unread</span></a> · </> : null}<a href="/control/security">Security</a> · <SignOutButton /></p>
        </div>
      </header>
      <aside className={m.demo} aria-label="Data notice"><DataChip label={shell.label} />{sample ? <SampleNotice status={sample} /> : null}<DemoBar dataMode={shell.dataMode} who={{ userId: ctx.userId, name: ctx.name, email: ctx.email }} /></aside>
      {grace ? (
        <aside className={m.grace} aria-label="Two-factor sign-in" data-testid="mfa-grace">
          <p className={m.graceInner}>Set up two-factor sign-in (a passkey or an authenticator app) within {graceHours === 1 ? "the next hour" : `${graceHours} hours`}. After that, Clearline asks for it before you can continue. <a href="/control/security">Set up now</a></p>
        </aside>
      ) : null}
      <MerchantNav items={nav} label={shell.kind === "provider" ? "Provider console" : "Merchant reconciliation"} />
      <main className={m.mmain} id="main"><WorkspaceNotices notice={selfServe} contact={supportContact()} /><NavPendingFrame>{children}</NavPendingFrame></main>
      <ShortcutSheet />
      <Toaster />
      <OrphanFlash />
      <footer className={m.mfooter}>
        <p>Read-only reconciliation: nothing here moves money or tokens. Provider statuses are claims, not proof{shell.dataMode === "demo" ? "; imported bank statements are not bank-authenticated; chain data in this demo build is recorded (fictional)" : shell.dataMode === "sample_company" ? "; this is a fictional sample company: its chain data is fictional sample data, not chain-verified, and its packs are never signed" : shell.dataMode === "live" ? "; imported bank statements are not bank-authenticated" : "; chain data in this pilot is a recorded fixture"}. {shell.label}.</p>
        <p className={m.powered}>powered by Clearline</p>
      </footer>
    </div>
  );
}
