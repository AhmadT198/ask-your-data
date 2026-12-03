import pg from "pg";
import { config } from "../config";
import { signScope } from "../scope/scope";
import { pgConfig } from "./tls";

let pools: { app: pg.Pool; query: pg.Pool } | undefined;
export function getPools() {
  if (pools) return pools;
  const c = config();
  const make = (connectionString: string, max: number) => {
    const p = new pg.Pool({ ...pgConfig(connectionString), max, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 5_000 });
    p.on("error", (e) => console.error("idle database connection lost:", e.message));
    // Without this, a connection that dies while in use ends the whole process.
    p.on("connect", (client) => { client.on("error", (e) => console.error("database connection lost:", e.message)); });
    return p;
  };
  return (pools = { app: make(c.DATABASE_URL_APP, 5), query: make(c.DATABASE_URL_QUERY, 4) });
}
export async function closePools() {
  const p = pools;
  pools = undefined;
  if (p) await Promise.all([p.app.end(), p.query.end()]);
}

export type Tx = Pick<pg.PoolClient, "query">;
/** The database can't take this right now. Nothing is wrong with the request; trying again is safe. */
export class BusyError extends Error {
  constructor(readonly reason: string, options?: ErrorOptions) {
    super(/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(reason)
      ? "The database can't be reached right now. Please try again in a few minutes."
      : "The database is busy right now. Please try again in a moment.", options);
  }
}
/** The deepest error's code: "connect ECONNREFUSED" hides inside an AggregateError. */
export const rootCode = (e: unknown): string => {
  let c = e as { code?: string; cause?: unknown; errors?: unknown[] } | undefined, code = "";
  while (c) { code = c.code ?? code; c = (c.cause ?? c.errors?.[0]) as typeof c; }
  return code;
};

/** The error as a BusyError if it means the database couldn't be reached or couldn't take the work (no
 *  connection, connection lost, too many connections, shutting down); otherwise the error unchanged. */
export function asOutage(e: unknown): unknown {
  if (e instanceof BusyError) return e;
  const code = rootCode(e), msg = String((e as Error)?.message ?? "");
  const outage = /^E[A-Z]+$/.test(code) || /^(08|53|57P)/.test(code) || /timeout exceeded when trying to connect|Connection terminated/i.test(msg);
  return outage ? new BusyError(code || msg, { cause: e }) : e;
}

/** Runs `work` on one connection, inside begin/commit or begin/rollback, within `ms` overall. A connection whose
 *  state isn't certain afterwards is closed instead of going back to the pool, where the next tenant would get it. */
export async function inTransaction<T>(pool: pg.Pool, ms: number, end: "commit" | "rollback", work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect().catch((e: Error) => { throw new BusyError(`connect ${rootCode(e)}: ${e.message}`, { cause: e }); });
  let discard = true;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new BusyError("deadline")), ms); });
  const steps = (async () => {
    await client.query("begin");
    try {
      const out = await work(client);
      await client.query(end);
      discard = false;
      return out;
    } catch (e) {
      // If even the rollback fails, the first error is still the one that says what happened.
      await client.query("rollback").then(() => { discard = false; }, () => {});
      throw e;
    }
  })();
  steps.catch(() => {}); // if the deadline wins, the late failure is already dealt with
  try {
    return await Promise.race([steps, deadline]);
  } catch (e) {
    const code = (e as { code?: string }).code;
    const lost = e instanceof Error && /^(Connection terminated|Client has encountered a connection error|read ECONNRESET)/.test(e.message);
    if (lost || (code && /^(53|57P|08)/.test(code))) throw new BusyError(code ?? "connection lost", { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
    client.release(discard);
  }
}

/** One transaction as the app's login, limited to one tenant by row-level security. Don't wait for anything
 *  but the database inside `work`: it holds one of five connections. */
export async function asTenant<T>(tenantId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return inTransaction(getPools().app, 12_000, "commit", async (client) => {
    const s = await client.query("select set_config('app.scope', $1, true), set_config('statement_timeout', '8000', true), set_config('TimeZone', 'UTC', true), session_user as who", [
      signScope(tenantId, config().SCOPE_SECRET),
    ]);
    // Any other login (an admin one, say) would quietly see every tenant.
    if (s.rows[0]?.who !== "fd_app") throw new Error("refusing to run as a login other than fd_app");
    return work(client);
  });
}
