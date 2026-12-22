/**
 * Test only (v4 M6, B125): the table owner adds an endpoint that listens to the given events, so a test can see what a
 * write queues without the key service the real "Add endpoint" needs (webhooks.test.ts covers that path). The secret is a
 * placeholder that is never used: nothing here sends.
 */
import { sql } from "drizzle-orm";
import { ownerDb } from "./harness";

export async function listenTo(orgId: string, userId: string, events: string[]): Promise<string> {
  const r = await ownerDb().execute(sql`insert into webhook_endpoints (org_id, id, url, events, secret_enc, created_by)
    values (${orgId}, gen_random_uuid(), 'https://ops.example.com/hooks/test', ${`{${events.join(",")}}`}::text[], ${"sealed-placeholder-".padEnd(48, "0")}, ${userId})
    returning id`);
  return (r.rows[0] as { id: string }).id;
}

export interface Queued { record: string; entity: string | null; status: string }
/** What is queued for `type` in this organisation, oldest first. */
export async function queued(orgId: string, type: string): Promise<Queued[]> {
  const r = await ownerDb().execute(sql`select record_id as record, entity_id as entity, record_status as status from webhook_deliveries
    where org_id = ${orgId} and event_type = ${type} order by event_at, id`);
  return r.rows as unknown as Queued[];
}
