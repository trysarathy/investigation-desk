import "server-only";
import { notFound } from "next/navigation";
import { merchantMember } from "./merchant-page";
import { tradeFinanceEnabled } from "./trade";

/**
 * A trade finance page: the flag is on (or, v1/email-access, the organisation is a sample company: its data mode from
 * the database) and the member reads the whole organisation; anyone else gets not-found.
 */
export async function tradeMember() {
  if (!tradeFinanceEnabled()) {
    const r = await merchantMember();
    if (r.shell.dataMode !== "sample_company" || r.ctx.entityScope !== null) notFound();
    return r;
  }
  const r = await merchantMember();
  if (r.ctx.entityScope !== null) notFound();
  return r;
}
