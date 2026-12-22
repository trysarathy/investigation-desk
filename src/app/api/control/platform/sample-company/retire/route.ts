import { json } from "@/server/http";
import { platformMutate } from "@/server/onboarding/http";
import { retireSampleCompany, SampleOrgInput } from "@/server/sample-company/platform";

export const dynamic = "force-dynamic";

/** v4 P0: retire an unfinished (e.g. stuck) sample company (platform operators only; anyone else: 404). Audited; nothing is deleted. */
export const POST = (req: Request) => platformMutate(req, async (p, body) => json(200, await retireSampleCompany(p, SampleOrgInput.parse(body))));
