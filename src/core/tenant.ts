import { asTenant } from "./db/pools";

export type Company = { id: string; name: string; slot: "a" | "b" };
/** The asking tenant's own name and which template it was copied from. Row-level security shows no other row. */
export async function company(tenantId: string): Promise<Company & { perMinute: number; perDay: number }> {
  const r = await asTenant(tenantId, (tx) => tx.query(
    "select t.id, t.name, t.slot, l.asks_per_minute, l.asks_per_day from fd.tenants t join fd.tenant_limits l on l.tenant_id = t.id where t.id = $1", [tenantId]));
  const row = r.rows[0];
  if (!row) throw new Error("unknown tenant");
  return { id: row.id, name: row.name, slot: row.slot, perMinute: row.asks_per_minute, perDay: row.asks_per_day };
}

/** "Northwind Repairs'" and "Brightline HVAC's" */
export const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
