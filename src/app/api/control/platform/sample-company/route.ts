import { errorResponse, json } from "@/server/http";
import { principalFrom } from "@/server/control-http";
import { platformMutate } from "@/server/onboarding/http";
import { createSampleCompany, sampleCompanies } from "@/server/sample-company/platform";

export const dynamic = "force-dynamic";

/** v1/email-access part B. Platform operators only (CLEARLINE_PLATFORM_CONSOLE=1 and platform_operators); anyone else: 404. */
export async function GET(req: Request) {
  try { return json(200, { sampleCompanies: await sampleCompanies(await principalFrom(req)) }); } catch (e) { return errorResponse(e); }
}

/** Create the (empty) sample company; the console then builds it with …/step. */
export const POST = (req: Request) => platformMutate(req, async (p) => json(201, await createSampleCompany(p)));
