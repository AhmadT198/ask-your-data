// Every question, query, block, limit hit, status change and token event. Written as the app's login, so
// each entry belongs to one tenant and only that tenant reads it.
import { asTenant, type Tx } from "../db/pools";

export type Outcome = "ok" | "blocked" | "limited" | "failed";
export type Entry = { actor: string; action: string; outcome: Outcome; detail?: Record<string, unknown>; inputTokens?: number; outputTokens?: number };

const clip = (v: unknown): unknown =>
  typeof v === "string" ? (v.length > 2000 ? v.slice(0, 2000) + "…" : v) : Array.isArray(v) ? v.slice(0, 20).map(clip)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, clip(x)])) : v;

export async function audit(tx: Tx, tenantId: string, e: Entry) {
  await tx.query(
    "insert into fd.audit_log (tenant_id, actor, action, outcome, detail, input_tokens, output_tokens) values ($1, $2, $3, $4, $5, $6, $7)",
    [tenantId, e.actor.slice(0, 120), e.action, e.outcome, JSON.stringify(clip(e.detail ?? {})), e.inputTokens ?? 0, e.outputTokens ?? 0],
  );
}
/** Its own transaction. If it can't be written, the caller fails too: nothing is answered unlogged. */
export const auditNow = (tenantId: string, e: Entry) => asTenant(tenantId, (tx) => audit(tx, tenantId, e));
