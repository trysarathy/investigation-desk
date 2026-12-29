import Link from "next/link";
import { V3Logo } from "@/components/Header";
import { APP_LINKS, EMAIL } from "@/lib/site";

/** Website v3 footer, from docs/design/website-v3/mockup.html. No status page exists yet, so none is linked. */
export default function Footer() {
  return (
    <footer className="v3-footer v3-dark">
      <div className="v3-wrap">
        <div className="v3-footer-grid">
          <div>
            <V3Logo />
            <p className="v3-fine">Read-only reconciliation for stablecoin payments. Made in Singapore.</p>
          </div>
          <nav aria-labelledby="ft-product">
            <h2 id="ft-product">Product</h2>
            <Link href="/#product">What it does</Link>
            <Link href="/#resolve">How it resolves</Link>
            <Link href="/#early-access">Early access</Link>
            <a href={APP_LINKS.demo}>Live demo</a>
          </nav>
          <nav aria-labelledby="ft-dev">
            <h2 id="ft-dev">Developers</h2>
            <Link href="/developers">API</Link>
            <Link href="/developers#webhooks">Webhooks</Link>
          </nav>
          <nav aria-labelledby="ft-company">
            <h2 id="ft-company">Company</h2>
            <Link href="/about">About</Link>
            <Link href="/security">Security</Link>
            <Link href="/contact">Contact</Link>
            <a href={"mailto:" + EMAIL}>Email</a>
            <Link href="/privacy">Privacy</Link>
          </nav>
          <nav aria-labelledby="ft-account">
            <h2 id="ft-account">Account</h2>
            <a href={APP_LINKS.signIn}>Sign in</a>
            <a href={APP_LINKS.signUp}>Create a workspace</a>
          </nav>
        </div>
        <div className="v3-footer-base">
          <span>© {new Date().getUTCFullYear()} Clearline · Singapore</span>
          <span>Clearline never holds keys, never moves money and never posts without approval.</span>
        </div>
      </div>
    </footer>
  );
}
