import "server-only";
import { eq } from "drizzle-orm";
import { RecordingChainClient, type VerifyChainClient } from "@/lib/clearline/merchant/chain";
import { NETWORKS } from "@/lib/clearline/merchant/config";
import { networksForMode } from "@/lib/clearline/merchant/sample-networks";
import { SAMPLE_CHAIN_HOST } from "@/lib/clearline/sample/chain-label";
import { decodePack } from "@/lib/clearline/sample/pack-codec";
import { SAMPLE_PACK } from "@/lib/clearline/sample/pack";
import * as t from "../db/schema";
import { AccessDenied, type TenantContext, withTenant } from "../tenant";

/**
 * v1/email-access part B: the SAMPLE CHAIN SOURCE. A sample company's payments are verified like a live organisation's
 * (the same verify step, the same stored chain facts), but against the transfers of the sample pack, never a real
 * chain: a sample company never sends a fictional hash to a chain provider, and a live organisation is never given
 * fictional chain data.
 *
 *  - It is selected only for an organisation whose data mode, read from the DATABASE inside the member's own tenant
 *    transaction (never from a request), is 'sample_company'; for any other organisation sampleChainClientFor refuses.
 *  - Every fact it serves names the evidence host "Sample chain data (fictional)", which the screens and packs show
 *    instead of "chain-verified" (merchant-ui chainStatusOf).
 *  - verifyClientFromEnv (src/server/chain-verify.ts) is unchanged: live organisations keep their configured client.
 */

export class SampleChainRefused extends AccessDenied {
  readonly code = "SAMPLE_CHAIN_REFUSED";
  constructor() { super(404, "Not found."); }
}

let recording: Promise<unknown> | undefined;
const packRecording = () => (recording ??= SAMPLE_PACK.chain().then((text) => decodePack<{ recording: unknown }>(text).recording).catch((e) => { recording = undefined; throw e; }));

/** The organisation's data mode, read from the database inside the member's tenant transaction. */
export async function orgModeFromDb(ctx: Pick<TenantContext, "userId" | "orgId">): Promise<string | null> {
  const [o] = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId)), { read: true });
  return o?.dataMode ?? null;
}

/** The sample chain source for a sample company, reading at `now`; refused (not found) for every other organisation. */
export async function sampleChainClientFor(ctx: Pick<TenantContext, "userId" | "orgId">, now: Date = new Date()): Promise<VerifyChainClient> {
  if ((await orgModeFromDb(ctx)) !== "sample_company") throw new SampleChainRefused();
  return new RecordingChainClient(await packRecording(), { now: now.toISOString(), host: SAMPLE_CHAIN_HOST, networks: networksForMode("sample_company", NETWORKS) });
}
