import { apiMatches, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/** v4 M5: GET /api/control/v1/matches with an API key (scope matches:read): match decisions. Read-only; there is no other method. */
export const GET = (req: Request) => apiV1(req, "matches:read", apiMatches);
