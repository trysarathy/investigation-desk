import type { Metadata } from "next";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { ProductMark } from "@/components/control/member-status";
import c from "@/components/control/control.module.css";
import { publishedKeyList } from "@/server/integrity/verify-service";
import { VerifyForm } from "./VerifyForm";
import v from "./verify.module.css";

export const metadata: Metadata = { title: "Verify a pack" };

/**
 * ledger-grade: the public page where anyone (an auditor, a bank, a customer) checks a Clearline evidence pack, a
 * month-end pack or a payment proof, with no sign-in and no access to any account: file hashes, inclusion proofs
 * against the daily Merkle roots, and the Ed25519 signatures against the published Clearline public key.
 */
export default function VerifyPage() {
  const keys = publishedKeyList();
  return (
    <main className={v.wrap} id="main">
      <div className={v.card}>
        <div className={v.top}>
          <p className={v.product}><ProductMark className={v.mark} />Clearline</p>
          <ThemeToggle />
        </div>
        <h1>Verify a pack</h1>
        <p className={v.lede}>Check a Clearline evidence pack, month-end pack or payment proof: that no file was changed, that every record is in a signed daily record, and that Clearline signed it. No account is needed.</p>
        <VerifyForm />
        <h2>The published Clearline public key</h2>
        {keys.length ? keys.map((k) => (
          <div key={k.keyId}>
            <p className={c.small}>Key id <span className={v.code} data-testid="published-key-id">{k.keyId}</span> ({k.alg}). <a href="/api/control/verify/public-key">Download the key (PEM)</a></p>
            <pre className={v.pem}>{k.pem}</pre>
          </div>
        )) : <p className={c.small} data-testid="no-signing-key">This deployment has no signing key configured, so its packs are marked UNSIGNED. Their hashes and proofs can still be checked, but nobody vouches for them.</p>}
        <h2>Check it yourself, offline</h2>
        <p className={c.small}>Auditors can run the same checks without this page, with Node.js and no other software:</p>
        <pre className={v.pem}>node scripts/verify-pack.mjs pack.zip --public-key clearline-pack-public-key.pem</pre>
      </div>
      <div className={v.foot}>
        <p>Read-only. Clearline does not move money. A pack proves what Clearline recorded and when; it is not a bank or chain confirmation.</p>
      </div>
    </main>
  );
}
