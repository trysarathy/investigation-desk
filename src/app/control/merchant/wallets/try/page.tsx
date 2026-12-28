import type { Metadata } from "next";
import Link from "next/link";
import { merchantMember } from "@/server/merchant-page";
import { TryWallet } from "@/components/merchant/TryWallet";
import { solanaTryOn, TRY_OFF_NOTICE, tryWalletOn } from "@/server/try-wallet";
import s from "@/components/control/control.module.css";
import o from "@/components/merchant/overview.module.css";

export const metadata: Metadata = { title: "Try a real wallet" };

/** v4 M4: paste one public address, see the stablecoin transfers it really received. Nothing is saved. */
export default async function TryWalletPage() {
  const { shell } = await merchantMember();
  return (
    <>
      <p className={o.crumb}>Setup / <Link href="/control/merchant/wallets">Wallets</Link></p>
      <h1 className={s.title}>Try a real wallet</h1>
      <p className={s.small}>Paste any public wallet address. Clearline reads the USDC and USDT it received straight from the chain and shows each transfer ready to match. {shell.dataMode === "live" ? "Nothing is saved." : "These are real transfers: nothing is saved, and they are kept apart from this workspace’s sample data."}</p>
      {tryWalletOn() ? null : <p className={s.small} role="note" data-testid="try-off-notice"><strong>Not switched on yet.</strong> {TRY_OFF_NOTICE}</p>}
      <TryWallet solana={solanaTryOn()} />
    </>
  );
}
