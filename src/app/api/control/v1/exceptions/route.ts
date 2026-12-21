import { apiExceptions, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/** v4 M5: GET /api/control/v1/exceptions with an API key (scope exceptions:read): exceptions. Read-only; there is no other method. */
export const GET = (req: Request) => apiV1(req, "exceptions:read", apiExceptions);
