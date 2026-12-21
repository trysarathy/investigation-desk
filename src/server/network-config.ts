import "server-only";
import { eq } from "drizzle-orm";
import { networksForMode } from "@/lib/clearline/merchant/sample-networks";
import * as t from "./db/schema";
import type { Tx } from "./db/client";

/**
 * v4 M4: network_config as this organisation sees it. The one place the server reads the table: the engine, the chain
 * check and the screens then agree on which networks are on and how deep a payment must be. The data mode comes from the
 * database, never from a request; anything but a sample company gets the stored rows unchanged. (Tokens need no such
 * helper: row-level security hides the sample-only rows, drizzle/0118.)
 */
export async function networkConfigOf(tx: Tx, orgId: string): Promise<(typeof t.networkConfig.$inferSelect)[]> {
  const [o] = await tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, orgId));
  return networksForMode(o?.dataMode, await tx.select().from(t.networkConfig));
}
