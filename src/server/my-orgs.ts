import "server-only";
import { cache } from "react";
import type { MyOrg } from "@/lib/clearline/sample/orgs";
import { membershipsFor, type Principal } from "./tenant";

/**
 * v1/email-access part C: the signed-in person's organisations (active memberships only, through the runtime role and
 * its row-level security), once per request: the header's organisation switcher and the sample company's note read it.
 */
const cached = cache(async (userId: string, name: string, email: string): Promise<MyOrg[]> =>
  (await membershipsFor({ userId, name, email })).map((m) => ({ slug: m.slug, name: m.name, kind: m.kind, dataMode: m.dataMode })));

export const myOrgs = (p: Principal): Promise<MyOrg[]> => cached(p.userId, p.name, p.email);
