import { json } from "@/server/http";
import { platformMutate } from "@/server/onboarding/http";
import { SampleOrgInput, stepSampleCompany } from "@/server/sample-company/platform";

export const dynamic = "force-dynamic";

/** One short build step of a sample company (platform operators only; anyone else: 404). Safe to repeat. */
export const POST = (req: Request) => platformMutate(req, async (p, body) => json(200, await stepSampleCompany(p, SampleOrgInput.parse(body))));
