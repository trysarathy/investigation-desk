/**
 * v4 Settings > Confirmation depths (B134): an organisation's own depth per network, applied on top of the network's
 * stored minimum. A depth is only ever RAISED: the larger of the two wins, so a stale or wrong row can never make a
 * transfer final sooner than network_config says (the database refuses a lower row too, drizzle/0137). Pure.
 */

export const DEPTH_MAX = 10_000;

/** network_config writes "arbitrum-one"; the readers write "arbitrum_one". Both name the same network here. */
const same = (a: string, b: string) => a.replaceAll("-", "_") === b.replaceAll("-", "_");

export function withOrgDepths<T extends { network: string; confirmationsRequired: number }>(
  rows: readonly T[], own: readonly { network: string; confirmationsRequired: number }[],
): T[] {
  return rows.map((r) => {
    const o = own.find((x) => same(x.network, r.network));
    return o && o.confirmationsRequired > r.confirmationsRequired ? { ...r, confirmationsRequired: o.confirmationsRequired } : r;
  });
}

/** Why a requested depth cannot be saved, in plain words; null when it can. `floor` is the network's minimum. */
export function depthProblem(requested: unknown, floor: number): string | null {
  if (typeof requested !== "number" || !Number.isInteger(requested)) return "Enter a whole number of blocks.";
  if (requested < floor) return `This network needs at least ${floor.toLocaleString("en-US")} blocks. A depth can be raised, never lowered below that.`;
  if (requested > DEPTH_MAX) return `At most ${DEPTH_MAX.toLocaleString("en-US")} blocks.`;
  return null;
}
