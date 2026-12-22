// Where the data came from: the company's own database, plus anything brought in from a spreadsheet.
import { asTenant } from "../db/pools";
import { ENTITIES } from "../sql/schema";

export type DataSource = { name: string; kind: string; tables: { name: string; rows: number }[]; importedAt: string | null };
const DATABASE = "company database";

/** What to say an answer is from. Null when it is all from the company database, which needs no saying. */
export async function answerSource(tenantId: string, tables: string[]): Promise<string | null> {
  const r = await asTenant(tenantId, (tx) => tx.query("select table_name, name, kind from fd.source_imports where table_name = any($1) order by name", [tables]));
  if (!r.rows.length) return null;
  const files = r.rows.map((x) => `${x.name} (${x.kind})`);
  return [...(tables.length > r.rows.length ? [DATABASE] : []), ...files].join(" + ");
}

/** Every source with its tables and row counts, for the Admin page. */
export async function dataSources(tenantId: string): Promise<DataSource[]> {
  return asTenant(tenantId, async (tx) => {
    const imports = (await tx.query("select table_name, name, kind, row_count, imported_at from fd.source_imports order by name")).rows;
    const files = new Set(imports.map((x) => x.table_name as string));
    // Table names come from our own list, never from a person.
    const own = ENTITIES.map((e) => e.name).filter((n) => !files.has(n));
    const counts = (await tx.query(own.map((n) => `select '${n}' as name, count(*)::int as rows from fd.${n}`).join(" union all "))).rows as { name: string; rows: number }[];
    return [
      { name: "Company database", kind: "PostgreSQL", tables: own.map((n) => counts.find((c) => c.name === n)!), importedAt: null },
      ...imports.map((x) => ({ name: x.name, kind: x.kind, tables: [{ name: x.table_name, rows: x.row_count }], importedAt: x.imported_at.toISOString() })),
    ];
  });
}
