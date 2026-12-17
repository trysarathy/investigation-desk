import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/server/authz";
import { merchantMember } from "@/server/merchant-page";
import { connectCards } from "@/lib/clearline/merchant/connect-hub";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";

export const metadata: Metadata = { title: "Connect" };

/**
 * Step 10 (spec §10 screen 7): where data comes in, in one place. Each card links to the page that already does the
 * work; nothing is configured here. Clearline reads wallets and files; it never holds keys or moves money.
 */
export default async function ConnectPage() {
  const { ctx } = await merchantMember();
  const setup = !!(process.env.DATABASE_PROVISIONING_URL || process.env.CLEARLINE_DB_FROM_NEON === "1");
  const cards = connectCards((p) => can(ctx.role, p), { unscoped: ctx.entityScope === null, setup });
  return (
    <>
      <div className={x.head}><div className={x.headText}>
        <h1 className={s.title}>Connect</h1>
        <p>Where Clearline&rsquo;s data comes from: your wallets, your provider and bank files, and your accounting system. Clearline only reads them.</p>
      </div></div>
      {cards.map((c) => (
        <section key={c.id} className={x.section} aria-labelledby={`connect-${c.id}`} data-testid={`connect-${c.id}`}>
          <div className={x.sectionHead}><h2 id={`connect-${c.id}`}>{c.title}</h2><p>{c.what}</p></div>
          <p className={x.links}><Link className={x.linkButton} href={c.href}>{c.action}</Link> <span className={x.note}>{c.who}</span></p>
        </section>
      ))}
    </>
  );
}
