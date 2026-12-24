import { NETWORKS } from "./config";
import type { DepthRow } from "./wallets-view";

export const DEPTHS_CSV_HEADER = ["network", "chain", "minimum_depth_blocks", "final_at", "used_for_matching"] as const;

/**
 * The "Confirmation depth" card's "Export CSV" (B166; brief design rules: every table exports): the card's rows in its
 * order (networks used for matching first), the chain named as the badge names it, the depth as a whole number of
 * blocks (the screen's "1,234 blocks" without grouping, so a spreadsheet reads a number), the finality words exactly as
 * shown and "yes"/"not yet". Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function depthsCsvRows(rows: readonly DepthRow[]): string[][] {
  const out: string[][] = [[...DEPTHS_CSV_HEADER]];
  for (const r of rows) {
    const blocks = /^([\d,]+) blocks?$/.exec(r.floor)?.[1]?.replaceAll(",", "") ?? r.floor;
    out.push([r.network, NETWORKS.find((n) => n.network === r.network)?.name ?? r.network, blocks, r.final, r.enabled ? "yes" : "not yet"]);
  }
  return out;
}
