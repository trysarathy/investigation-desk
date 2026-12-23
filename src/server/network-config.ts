import "server-only";
import { asc, eq } from "drizzle-orm";
import { isSampleCompanyMode } from "@/lib/clearline/data-mode";
import { networksForMode } from "@/lib/clearline/merchant/sample-networks";
import { withOrgDepths } from "@/lib/clearline/merchant/org-depths";
import * as t from "./db/schema";
import type { Tx } from "./db/client";

/**
 * v4 M4: network_config as this organisation sees it. The one place the server reads the table: the engine, the chain
 * check and the screens then agree on which networks are on and how deep a payment must be. Its own depth (Settings, B134) only ever raises a
 * network's. The data mode comes from the
 * database, never from a request; anything but a sample company gets the stored rows unchanged.
 */
export async function networkConfigOf(tx: Tx, orgId: string): Promise<(typeof t.networkConfig.$inferSelect)[]> {
  const [o] = await tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, orgId));
  const own = await tx.select().from(t.orgNetworkDepth).where(eq(t.orgNetworkDepth.orgId, orgId));
  return withOrgDepths(networksForMode(o?.dataMode, await tx.select().from(t.networkConfig)), own);
}

/** The minimum each network needs for this organisation before its own depth (B134): what an Admin may not go below. */
export async function networkFloorsOf(tx: Tx, orgId: string): Promise<(typeof t.networkConfig.$inferSelect)[]> {
  const [o] = await tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, orgId));
  return networksForMode(o?.dataMode, await tx.select().from(t.networkConfig));
}

/**
 * The tokens the engine matches on. Row-level security already hides the sample-only rows from the app (drizzle/0118);
 * the owner's login (seeds, maintenance) is not bound by it, so the same rule is applied here and both read one input.
 */
export async function tokenConfigOf(tx: Tx, orgId: string): Promise<(typeof t.tokenConfig.$inferSelect)[]> {
  const [o] = await tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, orgId));
  const rows = await tx.select().from(t.tokenConfig).orderBy(asc(t.tokenConfig.network), asc(t.tokenConfig.contract));
  return isSampleCompanyMode(o?.dataMode) ? rows : rows.filter((r) => !r.sampleOnly);
}
