import "server-only";
import { can } from "./authz";
import type { TenantContext } from "./tenant";

export interface NavItem { href: string; label: string; primary?: boolean }

const MERCHANT_NAV: NavItem[] = [
  { href: "/control/merchant/getting-started", label: "Get started" },
  { href: "/control/merchant/overview", label: "Overview" },
  { href: "/control/merchant", label: "Daily report" },
  { href: "/control/merchant/payments", label: "Payments" },
  { href: "/control/merchant/invoices", label: "Invoices" },
  { href: "/control/merchant/reconciliation", label: "Reconciliation" },
  { href: "/control/merchant/exceptions", label: "Exceptions" },
  { href: "/control/merchant/batches", label: "Batches" },
  { href: "/control/merchant/connect", label: "Connect" },
  { href: "/control/merchant/uploads", label: "Uploads" },
  { href: "/control/merchant/runs", label: "Runs" },
  { href: "/control/merchant/approvals", label: "Approvals" },
  { href: "/control/merchant/notifications", label: "Notifications" },
  { href: "/control/merchant/month-end", label: "Close" },
  { href: "/control/merchant/evidence", label: "Evidence" },
  { href: "/control/merchant/accounting", label: "Accounting export" },
  { href: "/control/merchant/journal", label: "Journal" },
  { href: "/control/merchant/reports", label: "Reports" },
  { href: "/control/merchant/ledger", label: "Ledger" },
  { href: "/control/merchant/posting-rules", label: "Posting rules" },
  { href: "/control/merchant/pilot", label: "Pilot metrics" },
  { href: "/control/merchant/wallets", label: "Wallets" },
  { href: "/control/merchant/developers", label: "Developers" },
  { href: "/control/merchant/settings", label: "Settings" },
];

const PROVIDER_NAV: NavItem[] = [
  { href: "/control/merchant/provider", label: "Merchants" },
  { href: "/control/merchant/provider/onboarding", label: "Onboarding" },
  { href: "/control/merchant/provider/pilot", label: "Pilot metrics" },
];

/** Master prompt v3 §9: the left nav reads Close · Payments · Exceptions · Batches · Evidence · Connect · Admin (B30). */
export const PRIMARY_NAV_ORDER = [
  "/control/merchant/month-end",
  "/control/merchant/payments",
  "/control/merchant/exceptions",
  "/control/merchant/batches",
  "/control/merchant/evidence",
  "/control/merchant/connect",
  "/control/merchant/admin",
] as const;

/** The §9 items first, in that order and marked primary; every other page after them in its previous order. Filters nothing. */
export function orderNav(items: readonly NavItem[]): NavItem[] {
  const rank = (href: string) => (PRIMARY_NAV_ORDER as readonly string[]).indexOf(href);
  const primary = items.filter((i) => rank(i.href) >= 0).sort((a, b) => rank(a.href) - rank(b.href)).map((i) => ({ ...i, primary: true }));
  return [...primary, ...items.filter((i) => rank(i.href) < 0)];
}

/**
 * The merchant workspace menu for this member's role (moved unchanged from the merchant layout so the command palette
 * uses the very same filtering): the nav shows these pages and the palette offers only these.
 */
export function merchantNavFor(ctx: Pick<TenantContext, "role" | "entityScope">, kind: "merchant" | "provider", opts: { sampleCompany?: boolean } = {}): NavItem[] {
  return kind === "merchant" ? orderNav(roleNav(ctx, kind, opts)) : roleNav(ctx, kind, opts);
}

function roleNav(ctx: Pick<TenantContext, "role" | "entityScope">, kind: "merchant" | "provider", opts: { sampleCompany?: boolean }): NavItem[] {
  // rc8 founder decision 3: the evidence packs page is listed only for the roles that may download them
  const evidenceFiltered = MERCHANT_NAV.filter((i) => i.href !== "/control/merchant/evidence" || can(ctx.role, "merchant_export"))
    // v4 M5: API keys are an Admin's (with access to every entity), so only that Admin sees the Developers page listed
    // (B286: in a sample company everyone sees it listed: a member who cannot manage keys sees the read-only example)
    .filter((i) => i.href !== "/control/merchant/developers" || opts.sampleCompany === true || (can(ctx.role, "manage_members") && ctx.entityScope === null));
  // v1/ledger-grade part 6: "Trade cases" only with CLEARLINE_TRADE_FINANCE=1, for members with access to every entity
  // (v1/email-access: or in a sample company, whose fictional trade cases show whatever the flag)
  const trade = (process.env.CLEARLINE_TRADE_FINANCE === "1" || opts.sampleCompany === true) && ctx.entityScope === null && can(ctx.role, "read");
  const at = evidenceFiltered.findIndex((i) => i.href === "/control/merchant/exceptions") + 1;
  const merchantNav = trade ? [...evidenceFiltered.slice(0, at), { href: "/control/merchant/trade", label: "Trade cases" }, ...evidenceFiltered.slice(at)] : evidenceFiltered;
  // v1 phase 1.4: the access review, for an Admin of the merchant or the provider with access to every entity
  const review = can(ctx.role, "access_review") && ctx.entityScope === null ? [{ href: "/control/merchant/access-review", label: "Access review" }] : [];
  // v1 phase 4: an Auditor sees only its own page
  return can(ctx.role, "audit_download") ? [{ href: "/control/merchant/audit", label: "Audit" }] : kind === "merchant" ? [...merchantNav, ...(can(ctx.role, "manage_members") ? [...((process.env.DATABASE_PROVISIONING_URL || process.env.CLEARLINE_DB_FROM_NEON === "1") && ctx.entityScope === null ? [{ href: "/control/merchant/setup", label: "Setup" }] : []), { href: "/control/merchant/admin", label: "Admin" }] : []), ...review] : [...PROVIDER_NAV, ...review];
}

/** Command-palette actions this role may take: links to the page where the work starts. Never approve (no shortcut, no palette entry). */
export function merchantActionsFor(ctx: Pick<TenantContext, "role">, nav: readonly NavItem[]): NavItem[] {
  const has = (href: string) => nav.some((i) => i.href === href);
  return [
    ...(can(ctx.role, "merchant_upload") && has("/control/merchant/uploads") ? [{ href: "/control/merchant/uploads", label: "Upload a file" }] : []),
    ...(can(ctx.role, "investigate") && has("/control/merchant/exceptions") ? [{ href: "/control/merchant/exceptions", label: "Work the open exceptions" }] : []),
    ...(has("/control/merchant/month-end") ? [{ href: "/control/merchant/month-end", label: "Check the month-end close" }] : []),
  ];
}

/** v4 brief (approved design, 21 Dec 2026): the sidebar sections WORKSPACE · ACCOUNTING · SETUP. */
export interface NavSection { title: string | null; items: NavItem[]; /** B359: the folded "More" group, closed unless the current page is in it. */ more?: boolean }

/**
 * B359 (mockups 01–07: the sidebar lists Overview, Transactions, Invoices, Reconciliation, Exceptions · Journal, Reports,
 * Integrations · Wallets, Developers, Settings). Every other page a role may open stays one click away under "More",
 * in the order the sections name it, so nothing becomes unreachable and no role sees a page it could not before.
 */
export const MOCKUP_SIDEBAR: readonly string[] = [
  "/control/merchant/overview", "/control/merchant/payments", "/control/merchant/invoices", "/control/merchant/reconciliation", "/control/merchant/exceptions",
  "/control/merchant/journal", "/control/merchant/reports", "/control/merchant/connect",
  "/control/merchant/wallets", "/control/merchant/developers", "/control/merchant/settings",
];

/**
 * The pages each sidebar section lists, in order, with the sidebar's label where it differs from the page's own (B57).
 * A v4 label is used only where an existing page already is that screen (Payments → Transactions,  * Connect → Integrations); pages the v4 screens will absorb in M3b keep their own names until then, so nothing is
 * unreachable and no link promises a screen that is not built yet.
 */
const SIDEBAR: { title: string; items: { href: string; label?: string }[] }[] = [
  { title: "Workspace", items: [{ href: "/control/merchant/overview" }, { href: "/control/merchant/payments", label: "Transactions" }, { href: "/control/merchant/invoices" }, { href: "/control/merchant/reconciliation" }, { href: "/control/merchant/exceptions" }, { href: "/control/merchant/month-end" }, { href: "/control/merchant/batches" }, { href: "/control/merchant/approvals" }, { href: "/control/merchant/trade" }, { href: "/control/merchant/runs" }, { href: "/control/merchant", label: "Daily report" }] },
  { title: "Accounting", items: [{ href: "/control/merchant/journal" }, { href: "/control/merchant/reports" }, { href: "/control/merchant/connect", label: "Integrations" }, { href: "/control/merchant/posting-rules" }, { href: "/control/merchant/evidence" }, { href: "/control/merchant/accounting" }, { href: "/control/merchant/pilot" }, { href: "/control/merchant/ledger", label: "Ledger connection" }, { href: "/control/merchant/uploads", label: "Uploads & mapping" }] },
  { title: "Setup", items: [{ href: "/control/merchant/setup" }, { href: "/control/merchant/wallets" }, { href: "/control/merchant/developers" }, { href: "/control/merchant/settings" }, { href: "/control/merchant/admin", label: "Roles & access" }, { href: "/control/merchant/access-review" }, { href: "/control/merchant/audit" }, { href: "/control/security", label: "Security" }, { href: "/control/merchant/notifications" }, { href: "/control/merchant/getting-started" }] },
];

/**
 * The role-filtered nav (merchantNavFor) grouped into the v4 sidebar sections. Filters nothing and adds nothing a role
 * may not see: every page of `items` appears exactly once (a page no section names goes last in Setup), and the one
 * extra link is Security, which every signed-in member already reaches from the header. A provider console keeps one
 * untitled section.
 */
export function sidebarSections(items: readonly NavItem[], kind: "merchant" | "provider"): NavSection[] {
  if (kind === "provider") return [{ title: null, items: [...items] }, { title: "Setup", items: [{ href: "/control/security", label: "Security" }] }];
  const byHref = new Map(items.map((i) => [i.href, i]));
  const placed = new Set<string>();
  const sections: NavSection[] = SIDEBAR.map((s) => ({
    title: s.title,
    items: s.items.flatMap((want) => {
      const have = byHref.get(want.href);
      if (!have && want.href !== "/control/security") return [];
      placed.add(want.href);
      return [{ href: want.href, label: want.label ?? have?.label ?? want.href, ...(have?.primary ? { primary: true } : {}) }];
    }),
  }));
  const rest = items.filter((i) => !placed.has(i.href));
  sections[2].items.push(...rest);
  // B359: the mockups' pages stay in their sections; the rest fold into "More", in the same order
  const shown = (i: NavItem) => MOCKUP_SIDEBAR.includes(i.href);
  const more: NavSection = { title: "More", items: sections.flatMap((s) => s.items.filter((i) => !shown(i))), more: true };
  // a role that sees none of the mockups' pages (an Auditor: only Audit) keeps its pages in plain view
  if (!sections.some((s) => s.items.some(shown))) return sections.filter((s) => s.items.length > 0);
  return [...sections.map((s) => ({ ...s, items: s.items.filter(shown) })), more].filter((s) => s.items.length > 0);
}
