// Question -> SQL -> rows. The model only chooses the SQL: what runs is decided by the guard, what it can
// see by the database, and "today" by code.
import { generateText, tool, type LanguageModel, type ModelMessage } from "ai";
import { z } from "zod";
import { ModelFailure } from "../llm/chain";
import { guard, GuardError, type Refusal } from "../sql/guard";
import { QueryError, runGuarded, type QueryResult } from "../sql/run";
import { ENTITIES } from "../sql/schema";
import { knownValues, type Values } from "./values";

const day = (d: Date) => d.toISOString().slice(0, 10);
export function systemPrompt(company: string, today: string, values: Values = {}): string {
  const list = (key: string) => (values[key] ? `; exactly one of ${values[key].map((v) => `'${v.replace(/'/g, "''")}'`).join(", ")}` : "");
  const t = new Date(`${today}T00:00:00Z`);
  const month = (n: number) => day(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + n, 1)));
  return `You answer questions about the data of ${company}, a field service company, by writing one PostgreSQL SELECT.

Tables (every table holds only this company's rows):
${ENTITIES.map((e) => `${e.name}: ${e.about}\n${e.columns.map((c) => `  ${c.name} ${c.type}${c.about ? ` (${c.about}${list(`${e.name}.${c.name}`)})` : ""}`).join("\n")}`).join("\n")}

Dates: today is ${today} (UTC). This month is from ${month(0)} to before ${month(1)}; last month from ${month(-1)} to before ${month(0)}.
Write dates as literals such as timestamptz '${month(-1)}'. now(), current_date and words like 'today' don't work.

Rules
- Call run_readonly_query with one SELECT that answers the whole question, including any sum the question asks for, and final = true. Those rows are shown as the answer.
- You rarely need to look anything up first: join the tables, or use a subquery, instead. If you must, set final = false and you get the rows back. A number inside a name is not an id.
-  Only SELECT, only these tables, no *, no schema names, at most 20 columns.
- No regular expressions, string_agg, array_agg, generate_series or rollup. For durations in hours use extract(epoch from (a - b)) / 3600.
- Give every output column a short readable name. Put the label first and the number next. Show names, not ids, unless a ticket number is asked for.
- When the question gives a full name, match the whole name and ignore case and stray spaces: lower(trim(c.name)) = lower('Demo Customer 1'). LIKE '%Demo Customer 1%' would also match Demo Customer 12. Use ILIKE only for part of a name.
- For "which" or "who" questions about the most or least, return up to 10 rows in order, so ties and runners-up are visible. Break ties by name. Months as to_char(x, 'YYYY-MM').
- If a query fails, fix it and call the tool again.
- If these tables can't answer the question, call decline. Never guess.`;
}

export type PlanResult =
  | { kind: "rows"; sql: string; tables: string[]; result: QueryResult; usage: Usage }
  | { kind: "declined"; reason: string; usage: Usage }
  | { kind: "refused"; refusal: Refusal; usage: Usage }
  | { kind: "failed"; why: string; usage: Usage };
export type Usage = { calls: number; input: number; output: number };

/**
 * Models sometimes look up a customer's id first and mean to count in a second query. The first rows are what
 * people see, so a lookup would be shown as the answer ("Demo Customer 1: 1 id"). This catches it.
 */
function onlyLooksUp(question: string, sql: string, r: QueryResult): boolean {
  if (/\b(count|sum|avg|min|max|percentile_cont)\s*\(/i.test(sql)) return false;
  const isId = r.columns.map((c) => /^((customer|technician)_)?id$/i.test(c));
  const hasValue = r.rows.some((row) => row.some((v, i) => typeof v === "number" && !isId[i]));
  if (/\b(how many|how much|number of)\b/i.test(question)) return !hasValue;
  return !hasValue && isId.includes(true) && !/\b(tickets|ticket_messages|price_list)\b/i.test(sql);
}

/** The first rows of a table with no condition, order or total: how a model looks around before it writes the real query. */
const looksAround = (sql: string) => /\bLIMIT \d+\s*$/.test(sql) && !/\b(WHERE|GROUP BY|ORDER BY|JOIN|DISTINCT)\b/.test(sql) && !/\b(count|sum|avg|min|max|percentile_cont)\s*\(/i.test(sql);

/** A labour question answered from the price list without picking the labour rows: parts' prices would pass as rates. */
const mixesLabour = (question: string, sql: string) => /\blabou?r\b/i.test(question) && /\bprice_list\b/i.test(sql) && /\bprice\b/i.test(sql) && !/'labour'/i.test(sql) && !/labour/i.test(sql.match(/LIKE\s+'[^']*'/gi)?.join() ?? "");

/**
 * Tickets per technician with a LEFT JOIN and count(*): someone with no tickets still has one (empty) row, so they
 * show 1 instead of 0. "is null" is left alone: that is how people without any are found, and there count(*) is right.
 */
const countsEmptyRows = (sql: string) => /\bLEFT\s+(OUTER\s+)?JOIN\s+(tickets|ticket_messages)\b/i.test(sql) && /\bcount\s*\(\s*\*\s*\)/i.test(sql) && /\bGROUP\s+BY\b/i.test(sql) && !/\bWHERE\b[\s\S]*\bIS\s+NULL\b/i.test(sql);

const MAX_STEPS = 3;
const tools = {
  run_readonly_query: tool({ description: "Run one read-only SELECT on this company's data.", inputSchema: z.object({
    sql: z.string(),
    final: z.boolean().describe("true when these rows alone answer the whole question; false when you are only looking something up first"),
  }) }),
  decline: tool({ description: "Say the data can't answer this question.", inputSchema: z.object({ reason: z.string() }) }),
};

export async function plan(o: { llm: LanguageModel; tenantId: string; company: string; today: string; question: string; timeoutMs?: number }): Promise<PlanResult> {
  const usage: Usage = { calls: 0, input: 0, output: 0 };
  const messages: ModelMessage[] = [{ role: "user", content: o.question }];
  const instructions = systemPrompt(o.company, o.today, await knownValues(o.tenantId));
  let asked = ""; // the query the model was asked to think over
  let last: PlanResult = { kind: "failed", why: "the model ran no query", usage };
  for (let i = 0; i < MAX_STEPS; i++) {
    usage.calls++;
    const r = await generateText({
      model: o.llm, instructions, messages, tools, toolChoice: "required", temperature: 0,
      maxRetries: 0, abortSignal: AbortSignal.timeout(o.timeoutMs ?? 12_000),
    });
    usage.input += r.usage.inputTokens ?? 0;
    usage.output += r.usage.outputTokens ?? 0;
    const call = r.toolCalls[0];
    // An empty or cut-off reply is a failure, not "nothing to do".
    if (!call) throw new ModelFailure(`no tool call (${r.finishReason})`);
    if (call.toolName === "decline") return { kind: "declined", reason: String((call.input as { reason?: string }).reason ?? ""), usage };
    const sql = String((call.input as { sql?: string }).sql ?? "");
    let error: string;
    try {
      let q = await guard(sql);
      // "Which one has the most" written as ORDER BY ... LIMIT 1 hides a tie. Show the top ten instead, so a
      // tie is visible in the table and in the sentence. (Asked in the prompt too; models don't always listen.)
      if (/\bORDER BY\b/.test(q.sql) && /\nLIMIT 1$/.test(q.sql)) q = await guard(q.sql.replace(/\nLIMIT 1$/, "\nLIMIT 10"));
      const result = await runGuarded(o.tenantId, q);
      const doubt = looksAround(q.sql)
        ? "That lists rows without answering anything yet. If the person asked for this list, run the same query again. Otherwise write one SELECT that answers the question: filter, join or total as needed."
        : mixesLabour(o.question, q.sql)
          ? "price is an hourly labour rate only where kind = 'labour'; other rows are parts. If the person asked about both, run the same query again. Otherwise add kind = 'labour'."
          : null;
      if (doubt && asked !== q.sql && (call.input as { final?: boolean }).final !== false) {
        // Asked once, not refused: "show me the price list" is a real question, and the same query again is its answer.
        asked = q.sql;
        messages.push({ role: "assistant", content: [{ type: "tool-call", toolCallId: call.toolCallId, toolName: call.toolName, input: call.input }] });
        messages.push({ role: "tool", content: [{ type: "tool-result", toolCallId: call.toolCallId, toolName: call.toolName, output: { type: "text", value: doubt } }] });
        last = { kind: "failed", why: "the model didn't settle on a query", usage };
        continue;
      }
      // Only the model knows it was a first step, so it says so and gets the rows. They are never shown as the answer.
      if ((call.input as { final?: boolean }).final === false) {
        messages.push({ role: "assistant", content: [{ type: "tool-call", toolCallId: call.toolCallId, toolName: call.toolName, input: call.input }] });
        messages.push({ role: "tool", content: [{ type: "tool-result", toolCallId: call.toolCallId, toolName: call.toolName, output: { type: "text", value: `${JSON.stringify({ columns: result.columns, rows: result.rows.slice(0, 15) })}\nNow write the one SELECT that answers the whole question, with final = true.` } }] });
        last = { kind: "failed", why: "the model never reached a final query", usage };
        continue;
      }
      const empty = countsEmptyRows(q.sql);
      if (!empty && !onlyLooksUp(o.question, q.sql, result)) return { kind: "rows", sql: q.sql, tables: q.tables, result, usage };
      error = empty
        ? "with LEFT JOIN, count(*) gives 1 where there are no tickets. Count the joined table's id instead, such as count(k.id)."
        : "this query only looks something up; it doesn't answer the question. Write one SELECT that answers it, joining the tables you need.";
      last = { kind: "failed", why: empty ? "the count was wrong for people with none" : "the model only ran a lookup", usage };
    } catch (e) {
      if (e instanceof GuardError) {
        // Reaching for another company or for a write is not something to help the model get right.
        if (e.refusal.kind !== "shape") return { kind: "refused", refusal: e.refusal, usage };
        last = { kind: "refused", refusal: e.refusal, usage };
        error = e.message;
      } else if (e instanceof QueryError) {
        last = { kind: "failed", why: e.message, usage };
        error = e.message;
      } else throw e;
    }
    messages.push({ role: "assistant", content: [{ type: "tool-call", toolCallId: call.toolCallId, toolName: call.toolName, input: call.input }] });
    messages.push({ role: "tool", content: [{ type: "tool-result", toolCallId: call.toolCallId, toolName: call.toolName, output: { type: "text", value: `Error: ${error}` } }] });
  }
  return last;
}
