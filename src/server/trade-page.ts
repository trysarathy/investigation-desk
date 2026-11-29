import "server-only";
import { notFound } from "next/navigation";
import { merchantMember } from "./merchant-page";
import { tradeFinanceEnabled } from "./trade";

/** A trade finance page: the flag is on and the member reads the whole organisation; anyone else gets not-found. */
export async function tradeMember() {
  if (!tradeFinanceEnabled()) notFound();
  const r = await merchantMember();
  if (r.ctx.entityScope !== null) notFound();
  return r;
}
