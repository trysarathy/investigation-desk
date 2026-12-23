import { apiV1, apiWallets } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/** v4 M5 (B139): GET /api/control/v1/wallets with an API key (scope wallets:read): the listed wallets. Read-only; there is no other method. */
export const GET = (req: Request) => apiV1(req, "wallets:read", apiWallets);
