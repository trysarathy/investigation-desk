import { json } from "@/server/http";
import { platformMutate } from "@/server/onboarding/http";
import { invitePerson, InvitePersonInput } from "@/server/onboarding/batch";

export const dynamic = "force-dynamic";

/**
 * v1/email-access part C: invite one person to several organisations (a role in each), one email or one link.
 * Platform operators only (CLEARLINE_PLATFORM_CONSOLE=1 and platform_operators); anyone else: 404.
 */
export const POST = (req: Request) => platformMutate(req, async (p, body) => json(201, await invitePerson(p, InvitePersonInput.parse(body))));
