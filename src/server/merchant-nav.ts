import "server-only";
import { can } from "./authz";
import type { TenantContext } from "./tenant";

export interface NavItem { href: string; label: string }

const MERCHANT_NAV: NavItem[] = [
  { href: "/control/merchant/getting-started", label: "Get started" },
  { href: "/control/merchant/overview", label: "Overview" },
  { href: "/control/merchant", label: "Daily report" },
  { href: "/control/merchant/payments", label: "Payments" },
  { href: "/control/merchant/exceptions", label: "Exceptions" },
  { href: "/control/merchant/batches", label: "Batches" },
  { href: "/control/merchant/uploads", label: "Uploads" },
  { href: "/control/merchant/runs", label: "Runs" },
  { href: "/control/merchant/approvals", label: "Approvals" },
  { href: "/control/merchant/notifications", label: "Notifications" },
  { href: "/control/merchant/month-end", label: "Month-end" },
  { href: "/control/merchant/evidence", label: "Evidence packs" },
  { href: "/control/merchant/accounting", label: "Accounting export" },
  { href: "/control/merchant/ledger", label: "Ledger" },
  { href: "/control/merchant/posting-rules", label: "Posting rules" },
  { href: "/control/merchant/pilot", label: "Pilot metrics" },
  { href: "/control/merchant/settings", label: "Settings" },
];

const PROVIDER_NAV: NavItem[] = [
  { href: "/control/merchant/provider", label: "Merchants" },
  { href: "/control/merchant/provider/onboarding", label: "Onboarding" },
  { href: "/control/merchant/provider/pilot", label: "Pilot metrics" },
];

/**
 * The merchant workspace menu for this member's role (moved unchanged from the merchant layout so the command palette
 * uses the very same filtering): the nav shows these pages and the palette offers only these.
 */
export function merchantNavFor(ctx: Pick<TenantContext, "role" | "entityScope">, kind: "merchant" | "provider", opts: { sampleCompany?: boolean } = {}): NavItem[] {
  // rc8 founder decision 3: the evidence packs page is listed only for the roles that may download them
  const evidenceFiltered = MERCHANT_NAV.filter((i) => i.href !== "/control/merchant/evidence" || can(ctx.role, "merchant_export"));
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

/** A top-level menu entry: one section and the pages under it, in menu order. */
export interface NavGroup { label: string; items: NavItem[] }

/**
 * UX 1 (navigation): the merchant menu's ~17 pages, grouped into six sections a finance controller reads at a glance.
 * Every page keeps its address and its label (the command palette still lists each one); only the menu nests them.
 * Sections with no page for this role are left out, so an Auditor (one page) or a provider (three) is not grouped
 * into empty menus. A page not listed here goes to Settings, so no page can drop out of the menu.
 */
const SECTIONS: { label: string; hrefs: string[] }[] = [
  { label: "Inbox", hrefs: ["/control/merchant/exceptions", "/control/merchant", "/control/merchant/approvals", "/control/merchant/notifications", "/control/merchant/getting-started"] },
  { label: "Payments", hrefs: ["/control/merchant/payments", "/control/merchant/batches", "/control/merchant/runs", "/control/merchant/trade"] },
  { label: "Close", hrefs: ["/control/merchant/month-end", "/control/merchant/ledger", "/control/merchant/accounting", "/control/merchant/posting-rules"] },
  { label: "Uploads", hrefs: ["/control/merchant/uploads"] },
  { label: "Reports", hrefs: ["/control/merchant/overview", "/control/merchant/evidence", "/control/merchant/pilot", "/control/merchant/audit"] },
  { label: "Settings", hrefs: ["/control/merchant/settings", "/control/merchant/setup", "/control/merchant/admin", "/control/merchant/access-review"] },
];

export function merchantNavGroups(items: readonly NavItem[], kind: "merchant" | "provider"): NavGroup[] {
  // a provider console (three pages) or a single-page role keeps a flat menu: one entry per page
  if (kind === "provider" || items.length <= SECTIONS.length) return items.map((i) => ({ label: i.label, items: [i] }));
  const groups = SECTIONS.map((s) => ({ label: s.label, items: s.hrefs.flatMap((h) => items.filter((i) => i.href === h)) }));
  const known = new Set(SECTIONS.flatMap((s) => s.hrefs));
  groups[groups.length - 1].items.push(...items.filter((i) => !known.has(i.href)));
  return groups.filter((g) => g.items.length > 0);
}
