import { json } from "@/server/http";
import { platformMutate } from "@/server/onboarding/http";
import { resetSampleCompany, SampleOrgInput } from "@/server/sample-company/platform";

export const dynamic = "force-dynamic";

/**
 * Reset a sample company (platform operators only; anyone else: 404): a fresh one is created and then built with
 * …/step; when it is finished the real people's memberships move to it and the old one is retired. Nothing is deleted.
 */
export const POST = (req: Request) => platformMutate(req, async (p, body) => json(201, await resetSampleCompany(p, SampleOrgInput.parse(body))));
