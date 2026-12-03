import { json } from "@/server/http";
import { publicMutate } from "@/server/onboarding/http";
import { acceptAnyInvitation } from "@/server/onboarding/batch";
import { AcceptInput } from "@/server/onboarding/invitations";
import { orgSelectionCookie } from "@/server/org-cookie";

export const dynamic = "force-dynamic";

/**
 * Accept an invitation with its one-time token (no session: the token is the proof). Then the person signs in.
 * v1/email-access part C: the token may be a single invitation's or a multi-organisation invitation's (tried in that
 * order; an unknown link gets the same answer either way). When the person now belongs to a sample company and a live
 * organisation, the sample company is selected (the `clearline_org` cookie), so they land there after signing in.
 */
export const POST = (req: Request) => publicMutate(req, async (body) => {
  const r = await acceptAnyInvitation(AcceptInput.parse(body));
  return json(200, r, r.landing ? { "Set-Cookie": orgSelectionCookie(r.landing) } : undefined);
});
