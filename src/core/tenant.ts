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

/** "Demo Company 1's" and "Demo Company 2's" */
export const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/**
 * Does the text name a company like ours that isn't ours: "Demo Company 7", or "company 2" for short? It looks only
 * at the text and our own name, never at which companies exist, so the reply can't give that away.
 * A name without a number ("Acme Corp") could be a customer, so it goes on as a normal question.
 */
export function namesOtherCompany(text: string, mine: string): boolean {
  const own = /^(.*\S)\s+(\d+)$/.exec(mine);
  if (!own) return false;
  const stem = own[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s_-]+");
  const number = `[\\s_-]*(?:#|no\\.?|number)?\\s*(\\d+|${WORDS.join("|")})\\b`;
  const named = [...text.matchAll(new RegExp(`\\b${stem}${number}`, "gi"))];
  // Short form: up to three digits, so "our company 2026 revenue" stays a question about a year.
  const short = [...text.matchAll(/\bcompany[\s_-]*(?:#|no\.?|number)?\s*(\d{1,3})\b/gi)];
  return [...named, ...short].some((m) => {
    const word = WORDS.indexOf(m[1]!.toLowerCase());
    return (word >= 0 ? word : Number(m[1])) !== Number(own[2]);
  });
}
