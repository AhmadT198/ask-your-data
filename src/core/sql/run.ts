// Runs guarded SQL as the fd_query login, in a read-only transaction that sees one tenant.
import type { CustomTypesConfig } from "pg";
import { config } from "../config";
import { getPools, inTransaction } from "../db/pools";
import { signScope } from "../scope/scope";
import { isGuarded, type GuardedSql } from "./guard";

export const MAX_ROWS = 200;
const MAX_CELL = 400;
const TIMEOUT_MS = 3_000;
const DEADLINE_MS = 9_000;
// The planner's cost units. Questions about one tenant cost hundreds to a few thousand; a runaway join, millions.
export const MAX_COST = 200_000;
const MAX_PER_TENANT = 2;
const MAX_BYTES = 256_000; // for the whole answer: it goes to the model and to the browser
const BATCH = 20; // rows fetched at a time, so a huge answer is noticed before all of it has arrived

export type Cell = string | number | boolean | null;
export type QueryResult = { columns: string[]; rows: Cell[][]; truncated: boolean; cutText: boolean; ms: number };

/** The query itself was at fault (bad column, division by zero, too slow). Safe to show and to learn from. */
export class QueryError extends Error {}

// Values exactly as Postgres writes them; only ordinary numbers and booleans become JS values. A number JS
// can't hold exactly stays text, and so do NaN and Infinity, which JSON would turn into null.
const number = (v: string) => (/^-?\d{1,15}$/.test(v) || (/^-?[\d.]+$/.test(v) && v.replace(/[-.]/g, "").length <= 15) ? Number(v)
  : /^-?\d+\.\d+$/.test(v) && v.indexOf(".") <= 12 ? Number(Number(v).toFixed(6)) : v);
const float = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : v);
const PARSERS: Record<number, (v: string) => Cell> = {
  16: (v) => v === "t", 20: number, 21: Number, 23: Number, 700: float, 701: float, 1700: number,
  1184: (v) => v.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)?\+00$/, "$1T$2Z"),
};
const types = { getTypeParser: (oid: number) => PARSERS[oid] ?? ((v: string) => v) } as unknown as CustomTypesConfig;

const inFlight = new Map<string, number>();

export async function runGuarded(tenantId: string, q: GuardedSql): Promise<QueryResult> {
  if (!isGuarded(q)) throw new Error("refusing to run SQL that did not come from the guard");
  // The pool has four connections. One tenant may not hold them all.
  const running = inFlight.get(tenantId) ?? 0;
  if (running >= MAX_PER_TENANT) throw new QueryError("Two of your queries are already running. Wait for one to finish.");
  inFlight.set(tenantId, running + 1);
  try {
    return await inTransaction(getPools().query, DEADLINE_MS, "rollback", async (client) => {
      await client.query("set transaction read only"); // the pooler ignores a read-only connection setting
      const s = await client.query(
        `select set_config('app.scope', $1, true), set_config('statement_timeout', $2, true), set_config('search_path', 'fd', true),
                set_config('work_mem', '4MB', true), set_config('hash_mem_multiplier', '1', true), set_config('lock_timeout', '1000', true),
                set_config('max_parallel_workers_per_gather', '0', true), set_config('TimeZone', 'UTC', true), set_config('DateStyle', 'ISO, YMD', true),
                set_config('IntervalStyle', 'postgres', true), current_setting('transaction_read_only') as ro, session_user as who`,
        [signScope(tenantId, config().SCOPE_SECRET), String(TIMEOUT_MS)],
      );
      // Checked every time, because a wrong connection string would otherwise go unnoticed.
      if (s.rows[0]?.ro !== "on" || s.rows[0]?.who !== "fd_query") throw new Error("refusing to run AI-written SQL outside the read-only login");
      const started = Date.now();
      const send = (sql: string) => client.query({ text: sql, rowMode: "array", queryMode: "extended", types } as { text: string; rowMode: "array" })
        .catch((e: Error & { code?: string }) => {
          if (e.code === "57014" && Date.now() - started >= TIMEOUT_MS - 200) {
            throw new QueryError("That query took longer than 3 seconds, so it was stopped. Try a narrower question.");
          }
          if (e.code === "57014") throw new QueryError("The query was stopped before it finished. Please try again.");
          if (e.code && /^(0A|21|22|42|54)/.test(e.code)) throw new QueryError(`The database refused the query: ${e.message.slice(0, 200)}`);
          throw e;
        });
      const plan = (await send(`explain (format json) ${q.sql}`)).rows as unknown[][];
      const parsed = (typeof plan[0]?.[0] === "string" ? JSON.parse(plan[0][0]) : plan[0]?.[0]) as [{ Plan: { "Total Cost": number } }] | undefined;
      const cost = parsed?.[0]?.Plan?.["Total Cost"];
      if (typeof cost !== "number" || cost > MAX_COST) throw new QueryError("That query would look at too many combinations of rows. Join tables on their ids, or ask for less.");
      await send(`declare answer no scroll cursor for select * from (${q.sql}\n) as answer limit ${MAX_ROWS + 1}`);
      let columns: string[] = [];
      const rows: Cell[][] = [];
      let bytes = 0, truncated = false, cutText = false;
      for (;;) {
        if (rows.length && Date.now() - started > TIMEOUT_MS) throw new QueryError("That query took longer than 3 seconds, so it was stopped. Try a narrower question.");
        // Again before every fetch: the time limit must be ours even if the query could change it.
        if (rows.length) await client.query("select set_config('statement_timeout', $1, true)", [String(TIMEOUT_MS)]);
        const r = await send(`fetch ${BATCH} from answer`);
        columns = r.fields.map((f) => f.name);
        for (const row of r.rows as unknown as Cell[][]) {
          bytes += row.reduce<number>((n, v) => n + (typeof v === "string" ? v.length : 8), 0);
          rows.push(row.map((v) => {
            if (typeof v !== "string" || v.length <= MAX_CELL) return v;
            cutText = true;
            return v.slice(0, MAX_CELL).toWellFormed() + "…"; // a cut can split an emoji in two
          }));
        }
        if (bytes > MAX_BYTES) { truncated = true; break; }
        if (r.rows.length < BATCH || rows.length > MAX_ROWS) break;
      }
      if (rows.length > MAX_ROWS) truncated = true;
      return { columns, rows: rows.slice(0, MAX_ROWS), truncated, cutText, ms: Date.now() - started };
    });
  } finally {
    const left = (inFlight.get(tenantId) ?? 1) - 1;
    if (left > 0) inFlight.set(tenantId, left);
    else inFlight.delete(tenantId);
  }
}
