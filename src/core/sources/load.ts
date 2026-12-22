// Puts checked rows into the database: the company's old rows out, the new ones in, in one transaction.
import pg from "pg";
import type { Mapping, Value } from "./spreadsheet";

export type Source = { name: string; kind: string };
type Load = { slot: "a" | "b"; map: Mapping; rows: Record<string, Value>[]; source: Source; /** Begin and commit here. Without it, the caller's transaction is used. */ transaction?: boolean };

export async function importRows(admin: pg.Client, o: Load): Promise<void> {
  if (o.transaction) await admin.query("begin");
  try {
    const found = await admin.query("select id from fd.tenants where sandbox_id is null and slot = $1", [o.slot]);
    const tenant = found.rows[0]?.id as string | undefined;
    if (!tenant) throw new Error("the company isn't in the database yet: run pnpm db:seed first");
    const table = `fd.${pg.escapeIdentifier(o.map.table)}`, cols = o.map.fields.map((f) => f.to);
    await admin.query(`delete from ${table} where tenant_id = $1`, [tenant]);
    for (let i = 0; i < o.rows.length; i += 500) {
      const chunk = o.rows.slice(i, i + 500), width = cols.length + 1;
      const values = chunk.map((_, r) => `(${Array.from({ length: width }, (_, c) => `$${r * width + c + 1}`).join(",")})`).join(",");
      await admin.query(`insert into ${table} (tenant_id, ${cols.map((c) => pg.escapeIdentifier(c)).join(",")}) values ${values}`,
        chunk.flatMap((row) => [tenant, ...cols.map((c) => row[c] ?? null)]));
    }
    await admin.query(`insert into fd.source_imports (tenant_id, table_name, name, kind, row_count) values ($1,$2,$3,$4,$5)
      on conflict (tenant_id, table_name) do update set name = excluded.name, kind = excluded.kind, row_count = excluded.row_count, imported_at = now()`,
      [tenant, o.map.table, o.source.name, o.source.kind, o.rows.length]);
    if (o.transaction) await admin.query("commit");
  } catch (e) {
    if (o.transaction) await admin.query("rollback");
    throw e;
  }
}
