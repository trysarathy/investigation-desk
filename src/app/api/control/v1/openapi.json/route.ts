import { OPENAPI_V1 } from "@/lib/clearline/api-v1/openapi";

/** The API's description. Public: it holds no customer data, only what the endpoints accept and return. */
export const GET = () => Response.json(OPENAPI_V1);
