import { apiInvoices, apiV1 } from "@/server/api-v1";

export const dynamic = "force-dynamic";
/** v4 M5 (B133): GET /api/control/v1/invoices with an API key (scope invoices:read): invoices. Read-only; there is no other method. */
export const GET = (req: Request) => apiV1(req, "invoices:read", apiInvoices);
