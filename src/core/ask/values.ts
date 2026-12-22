// The words a column really holds, for the few columns people ask about by name. Without them a model guesses
// ('refrigerator' for 'Refrigerator') or lists the table to find out.
import { asTenant } from "../db/pools";
import { ENTITIES } from "../sql/schema";

export type Values = Record<string, string[]>;
const MAX = 30;

export async function knownValues(tenantId: string): Promise<Values> {
  // Table and column names come from our own list, never from a person.
  const cols = ENTITIES.flatMap((e) => e.columns.filter((c) => c.listValues).map((c) => [e.name, c.name] as const));
  return asTenant(tenantId, async (tx) => {
    const out: Values = {};
    for (const [t, c] of cols) {
      const r = await tx.query(`select distinct left(${c}, 60) as v from fd.${t} where ${c} is not null order by 1 limit ${MAX + 1}`);
      if (r.rows.length && r.rows.length <= MAX) out[`${t}.${c}`] = r.rows.map((x) => x.v as string); // a long list says nothing useful
    }
    return out;
  });
}
