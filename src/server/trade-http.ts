import "server-only";
import { json } from "./http";
import { mutate, mutateUpload, read } from "./control-http";
import { tradeFinanceEnabled, tradeOnFor } from "./trade";
import type { TenantContext } from "./tenant";

/**
 * v1/ledger-grade part 6: the trade finance routes answer 404 before anything else (session included) unless the
 * deployment sets CLEARLINE_TRADE_FINANCE=1; then the usual Control checks apply (Origin, session, organisation, MFA
 * gate, Idempotency-Key), and the service checks the role.
 */
const off = () => json(404, { error: { code: "NOT_FOUND", message: "Not found." } });

/**
 * v1/email-access: with the flag off, a member of a SAMPLE COMPANY (data mode from the database) still reaches its
 * trade cases; every other request answers exactly as before, 404, whatever failed first (session, organisation, MFA).
 */
async function sampleOnly(go: (inner: <A extends unknown[]>(run: (ctx: TenantContext, ...a: A) => Promise<Response>) => (ctx: TenantContext, ...a: A) => Promise<Response>) => Promise<Response>): Promise<Response> {
  let reached = false;
  const r = await go((run) => async (ctx, ...a) => {
    if (!(await tradeOnFor(ctx))) return off();
    reached = true;
    return run(ctx, ...a);
  });
  return reached ? r : off();
}

export const tradeRead = (req: Request, run: (ctx: TenantContext) => Promise<Response>) => (tradeFinanceEnabled() ? read(req, run) : sampleOnly((w) => read(req, w(run))));
export const tradeMutate = (req: Request, run: (ctx: TenantContext, body: unknown, key: string) => Promise<Response>) => (tradeFinanceEnabled() ? mutate(req, run) : sampleOnly((w) => mutate(req, w(run))));
export const tradeUpload = (req: Request, run: Parameters<typeof mutateUpload>[1]) => (tradeFinanceEnabled() ? mutateUpload(req, run) : sampleOnly((w) => mutateUpload(req, w(run as (ctx: TenantContext, ...a: unknown[]) => Promise<Response>) as Parameters<typeof mutateUpload>[1])));
