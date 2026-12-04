import { json } from "@/server/http";
import { platformMutate } from "@/server/onboarding/http";
import { AccessDenied } from "@/server/tenant";
import { deleteSelfServeOrg, setSelfServeLimits, setSelfServeSuspended } from "@/server/self-serve/platform";

export const dynamic = "force-dynamic";

const ACTIONS = { limits: setSelfServeLimits, suspend: setSelfServeSuspended, delete: deleteSelfServeOrg } as const;

/**
 * v1/self-serve part B: the platform console's Sign-ups actions (platform operators only; anyone else: 404), each
 * through a prov_selfserve_* function that checks the operator again and audits it in the organisation's log:
 * limits (raise a self-serve organisation's three limits), suspend (suspend or unsuspend) and delete (the typed
 * organisation name must match; the data is erased by the owner's next clean-up run).
 */
export const POST = (req: Request, { params }: { params: Promise<{ action: string }> }) => platformMutate(req, async (p, body) => {
  const { action } = await params;
  if (!Object.hasOwn(ACTIONS, action)) throw new AccessDenied(404, "Not found.");
  return json(200, await (ACTIONS[action as keyof typeof ACTIONS] as (pp: typeof p, b: unknown) => Promise<unknown>)(p, body));
});
