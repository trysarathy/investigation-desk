"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { APP_LINKS } from "@/lib/site";

/** Website v3 navigation, from docs/design/website-v3/mockup.html. */
export const NAV = [
  { href: "/#product", label: "Product" },
  { href: "/#how", label: "How it works" },
  { href: "/security", label: "Security" },
  { href: "/developers", label: "Developers" },
  { href: "/#early-access", label: "Early access" },
] as const;

export function V3Logo() {
  return (
    <Link href="/" className="v3-logo" aria-label="Clearline home">
      <span className="v3-mark" aria-hidden="true" />Clearline
    </Link>
  );
}

export default function Header() {
  const pathname = usePathname() || "/";
  const current = (href: string) => (pathname === href || pathname === href + "/" ? { "aria-current": "page" as const } : {});
  return (
    <header className="v3-nav v3-dark">
      <div className="v3-wrap v3-nav-row">
        <V3Logo />
        <nav className="v3-links" aria-label="Main">
          {NAV.map(n => <Link key={n.href} href={n.href} {...current(n.href)}>{n.label}</Link>)}
        </nav>
        <div className="v3-right">
          <a href={APP_LINKS.signIn}>Sign in</a>
          <a className="v3-btn v3-btn-white" href={APP_LINKS.signUp}>Get started</a>
        </div>
        {/* key resets the open state after client-side navigation */}
        <details className="v3-menu" key={pathname}>
          <summary aria-label="Menu">Menu</summary>
          <nav className="v3-menu-panel" aria-label="Mobile">
            {NAV.map(n => <Link key={n.href} href={n.href} {...current(n.href)}>{n.label}</Link>)}
            <a href={APP_LINKS.signIn}>Sign in</a>
            <a className="v3-btn v3-btn-white" href={APP_LINKS.signUp}>Get started</a>
          </nav>
        </details>
      </div>
    </header>
  );
}
