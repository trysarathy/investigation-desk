import { z } from "zod";
import { entityChainProgress, paymentChainCheck, processChainChecks } from "@/server/chain-checks";
import { mutate, read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";
// one worker pass ends inside 9 s (src/server/chain-checks.ts INVOCATION_MS); the re-run of matching can add a little
export const maxDuration = 30;

const Entity = z.string().min(1).max(64);

/**
 * feat/chain-live: an entity's chain-check progress ("x of y checked", ?entityId=), or one payment's latest check
 * (?orderId=). The Runs page and the payment page poll this while checks run.
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const q = new URL(req.url).searchParams;
  const orderId = q.get("orderId");
  if (orderId) return json(200, { check: await paymentChainCheck(ctx, z.string().min(1).max(128).parse(orderId)) });
  return json(200, await entityChainProgress(ctx, Entity.parse(q.get("entityId") ?? "")));
});

/**
 * feat/chain-live: do one short worker pass for the signed-in member's entity (the page calls this while checks are in
 * progress, so checks run before the cron fires), then answer the progress. A member who may not reconcile reads only.
 */
export const POST = (req: Request) => mutate(req, async (ctx, body) => {
  const { entityId } = z.object({ entityId: Entity }).strict().parse(body);
  const pass = await processChainChecks(ctx, { entityId });
  return json(200, { pass: { processed: pass.processed, done: pass.done, retried: pass.retried, failed: pass.failed, reconciled: pass.reconciled.length }, progress: await entityChainProgress(ctx, entityId) });
});
