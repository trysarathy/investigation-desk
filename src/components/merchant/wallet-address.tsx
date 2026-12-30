import { CopyButton, HashLink } from "@/components/ui";
import { explorerName, explorerUrl, shortenMiddle } from "@/components/ui/logic";
import u from "@/components/ui/ui.module.css";
import w from "./wallets.module.css";

/**
 * B330 (mockup 06-wallets-dark: "TXc2rB9…1mNa ⧉ Tronscan ↗"): a wallet's address in the Wallets table, shortened in ink,
 * the copy button, then the explorer named in words in the accent colour, instead of HashLink's unnamed icon. A network
 * with no named explorer keeps HashLink as it was. The visible words start the link's accessible name (axe
 * label-content-name-mismatch); the full address follows for a screen reader.
 */
export function WalletAddress({ value, network }: { value: string; network: string }) {
  const href = explorerUrl(network, "address", value), name = explorerName(network);
  if (!href || !name) return <HashLink value={value} network={network} kind="address" />;
  const short = shortenMiddle(value, 6, 4);
  return (
    <span className={`${u.hash} ${w.address}`} data-testid="wallet-address" data-value={value}>
      <span className={u.hashText} title={value}>
        <span aria-hidden={short !== value ? true : undefined}>{short}</span>
        {short !== value ? <span className={u.srOnly}>{value}</span> : null}
      </span>
      <CopyButton value={value} label={`Copy address ${value}`} />
      <a className={w.explorerName} href={href} target="_blank" rel="noopener noreferrer" data-testid="wallet-explorer">
        {name}<span className={u.srOnly}>{`, open address ${value} (new tab)`}</span> <span className={w.explorerExt} aria-hidden="true">↗</span>
      </a>
    </span>
  );
}
