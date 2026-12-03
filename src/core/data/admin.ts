import { audit } from "../audit/audit";
import { asTenant } from "../db/pools";

export type Usage = {
  today: { questions: number; answered: number; blocked: number; limited: number; summaries: number; mcpCalls: number; inputTokens: number; outputTokens: number };
  days: { day: string; questions: number; blocked: number }[];
};

/** Usage for this company, counted from its own audit log. */
export async function usage(tenantId: string): Promise<Usage> {
  return asTenant(tenantId, async (tx) => {
    const t = await tx.query(`
      select count(*) filter (where action = 'ask')::int as questions,
             count(*) filter (where action = 'ask' and outcome = 'ok')::int as answered,
             count(*) filter (where outcome = 'blocked')::int as blocked,
             count(*) filter (where outcome = 'limited')::int as limited,
             count(*) filter (where action = 'summary' and outcome = 'ok')::int as summaries,
             count(*) filter (where actor like 'mcp:%')::int as mcp_calls,
             coalesce(sum(input_tokens), 0)::int as input_tokens, coalesce(sum(output_tokens), 0)::int as output_tokens
      from fd.audit_log where at >= date_trunc('day', now())`);
    const d = await tx.query(`
      select to_char(g.day, 'YYYY-MM-DD') as day,
             count(a.*) filter (where a.action = 'ask')::int as questions, count(a.*) filter (where a.outcome = 'blocked')::int as blocked
      from generate_series(date_trunc('day', now()) - interval '6 days', date_trunc('day', now()), interval '1 day') g(day)
      left join fd.audit_log a on a.at >= g.day and a.at < g.day + interval '1 day'
      group by g.day order by g.day`);
    const r = t.rows[0];
    return {
      today: { questions: r.questions, answered: r.answered, blocked: r.blocked, limited: r.limited, summaries: r.summaries, mcpCalls: r.mcp_calls, inputTokens: r.input_tokens, outputTokens: r.output_tokens },
      days: d.rows,
    };
  });
}

export type AuditRow = { id: string; at: string; actor: string; action: string; outcome: string; detail: Record<string, unknown> };
export async function auditLog(tenantId: string, outcome?: string): Promise<AuditRow[]> {
  return asTenant(tenantId, async (tx) => {
    const r = await tx.query(
      `select id::text, at, actor, action, outcome, detail from fd.audit_log ${outcome ? "where outcome = $1" : ""} order by id desc limit 200`,
      outcome ? [outcome] : []);
    return r.rows.map((x) => ({ id: x.id, at: x.at.toISOString(), actor: x.actor, action: x.action, outcome: x.outcome, detail: x.detail }));
  });
}

export async function getLimits(tenantId: string) {
  return asTenant(tenantId, async (tx) => {
    const r = await tx.query("select asks_per_minute, asks_per_day from fd.tenant_limits where tenant_id = $1", [tenantId]);
    return { perMinute: r.rows[0].asks_per_minute as number, perDay: r.rows[0].asks_per_day as number };
  });
}

export async function setLimits(tenantId: string, perMinute: number, perDay: number, actor: string) {
  if (!Number.isInteger(perMinute) || perMinute < 1 || perMinute > 60) throw new RangeError("Questions per minute must be a whole number from 1 to 60.");
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > 1000) throw new RangeError("Questions per day must be a whole number from 1 to 1,000.");
  await asTenant(tenantId, async (tx) => {
    const before = await tx.query("select asks_per_minute, asks_per_day from fd.tenant_limits where tenant_id = $1", [tenantId]);
    await tx.query("update fd.tenant_limits set asks_per_minute = $2, asks_per_day = $3 where tenant_id = $1", [tenantId, perMinute, perDay]);
    await audit(tx, tenantId, { actor, action: "limits_changed", outcome: "ok", detail: { from: before.rows[0], to: { asks_per_minute: perMinute, asks_per_day: perDay } } });
  });
}
