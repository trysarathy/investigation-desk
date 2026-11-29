import "server-only";
import { json } from "./http";
import { mutate, mutateUpload, read } from "./control-http";
import { tradeFinanceEnabled } from "./trade";
import type { TenantContext } from "./tenant";

/**
 * v1/ledger-grade part 6: the trade finance routes answer 404 before anything else (session included) unless the
 * deployment sets CLEARLINE_TRADE_FINANCE=1; then the usual Control checks apply (Origin, session, organisation, MFA
 * gate, Idempotency-Key), and the service checks the role.
 */
const off = () => json(404, { error: { code: "NOT_FOUND", message: "Not found." } });

export const tradeRead = (req: Request, run: (ctx: TenantContext) => Promise<Response>) => (tradeFinanceEnabled() ? read(req, run) : Promise.resolve(off()));
export const tradeMutate = (req: Request, run: (ctx: TenantContext, body: unknown, key: string) => Promise<Response>) => (tradeFinanceEnabled() ? mutate(req, run) : Promise.resolve(off()));
export const tradeUpload = (req: Request, run: Parameters<typeof mutateUpload>[1]) => (tradeFinanceEnabled() ? mutateUpload(req, run) : Promise.resolve(off()));
