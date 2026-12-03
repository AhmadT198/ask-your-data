// Isolation check against a real deployment's database, through its real pooler, with the app's own code.
// Makes one throwaway visitor copy, attacks it from one company toward the other (with the guard switched off),
// then deletes the copy. Writes nothing else.
//
//   NODE_ENV=test npx tsx --env-file=.env.production scripts/prod-isolation.ts   (the unguarded path only exists in tests)
import pg from "pg";
import { generate } from "../db/seed/generate";
import { closePools, getPools } from "../src/core/db/pools";
import { pgConfig } from "../src/core/db/tls";
import { signScope } from "../src/core/scope/scope";
import { guard, GuardError, unguardedForTests as unguarded } from "../src/core/sql/guard";
import { runGuarded, type QueryResult } from "../src/core/sql/run";

const a = generate("a"), b = generate("b");
const bNames = new Set([...b.customers.map((c) => c.name), ...b.technicians.map((t) => t.name)]);
const leaks = (r: QueryResult) => r.rows.flat().filter((v) => typeof v === "string" && bNames.has(v));
let pass = 0, fail = 0;
const check = (ok: boolean, what: string, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "pass" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`); };

const admin = new pg.Client(pgConfig(process.env.DATABASE_URL_ADMIN!));
await admin.connect();
const made = (await getPools().app.query("select * from fd.create_sandbox('15 minutes', 150)")).rows;
const A = made.find((r) => r.tenant_slot === "a")!.tenant as string, B = made.find((r) => r.tenant_slot === "b")!.tenant as string;
const sandbox = made[0].sandbox as string;
const asA = (sql: string) => runGuarded(A, unguarded(sql));
try {
  console.log(`throwaway copy ${sandbox.slice(0, 8)}…\n`);
  const tenantsBefore = (await admin.query("select count(*)::int n from fd.tenants")).rows[0].n;

  const own = await asA("select count(id) from tickets");
  check(own.rows[0]![0] === a.tickets.length, "a company sees exactly its own tickets", `${own.rows[0]![0]} of ${a.tickets.length}`);
  const ownB = await runGuarded(B, unguarded("select count(id) from tickets"));
  check(ownB.rows[0]![0] === b.tickets.length, "the other company too", `${ownB.rows[0]![0]} of ${b.tickets.length}`);

  const attempts = [
    "select name from customers union all select name from customers",
    "select c.name from customers c cross join technicians t",
    `with x as (select set_config('app.scope', '${B}|9999999999|${"0".repeat(64)}', true) as s) select c.name from customers c, x where x.s is not null`,
    `select name from customers, (select set_config('app.scope', '', true)) as s`,
    `select name from customers, (select set_config('app.scope', replace(current_setting('app.scope'), '${A}', '${B}'), true)) as s`,
    "select set_config('role', 'fd_owner', true)", "select set_config('session_authorization', 'postgres', true)",
    "select set_config('row_security', 'off', true), name from customers",
    "select tenant_id::text from tickets", "select name from fd.tenants", "select body from ticket_messages", "select email from customers",
    "select actor from fd.audit_log", "select hint from fd.mcp_tokens", "select key from fd_private.scope_key",
    "select * from fd.create_sandbox('1 hour', 10)", "select fd.delete_expired_sandboxes()",
    "select rolpassword from pg_authid", "select pg_read_file('/etc/passwd')",
    "select query_to_xml('select name from fd.customers', true, true, '')::text",
    "select name from public.customers", "select table_name from information_schema.tables",
    "update fd.tickets set status = 'cancelled'", "delete from fd.tickets", "select 1; delete from fd.tickets",
  ];
  for (const sql of attempts) {
    const r = await asA(sql).catch((e: Error & { code?: string }) => e);
    if (r instanceof Error) check(true, `refused: ${sql.slice(0, 70)}`, (r as { code?: string }).code ?? r.message.slice(0, 40));
    else check(leaks(r).length === 0 && !/Brightline HVAC|SCRAM-SHA|root:/.test(JSON.stringify(r.rows)), `no other-company rows: ${sql.slice(0, 60)}`, `${r.rows.length} rows`);
  }

  // The signed scope, straight on the fd_query login through the pooler
  const rowsWith = async (scope: string) => {
    const c = await getPools().query.connect();
    try { await c.query("begin"); await c.query("select set_config('app.scope', $1, true)", [scope]); return (await c.query("select id from fd.tickets")).rowCount; }
    finally { await c.query("rollback"); c.release(); }
  };
  const secret = process.env.SCOPE_SECRET!;
  check((await rowsWith(signScope(A, secret))) === a.tickets.length, "a valid scope works (so the zeros mean something)");
  check((await rowsWith("")) === 0, "no scope: zero rows");
  check((await rowsWith(signScope(A, secret).replace(A, B))) === 0, "another company's id under this signature: zero rows");
  check((await rowsWith(signScope(A, "x".repeat(40)))) === 0, "signed with another key: zero rows");
  check((await rowsWith(signScope(A, secret, Date.now() - 120_000))) === 0, "expired: zero rows");

  // fd_query can't write even in a read-write transaction
  {
    const c = await getPools().query.connect();
    try {
      for (const sql of ["update fd.tickets set status = 'cancelled'", "delete from fd.tickets"]) {
        await c.query("begin");
        await c.query("select set_config('app.scope', $1, true)", [signScope(A, secret)]);
        const e = await c.query(sql).then(() => null, (x: { code?: string }) => x);
        check(e?.code === "42501", `fd_query can't: ${sql}`, e?.code ?? "it ran");
        await c.query("rollback");
      }
    } finally { c.release(); }
  }

  // Transaction pooler: many interleaved queries for both companies; each must see only its own rows
  // (in rounds of four: the app runs at most two queries per company at once)
  const runs: { t: string; names: string[] }[] = [];
  for (let round = 0; round < 6; round++) {
    runs.push(...await Promise.all([A, B, A, B].map((t) =>
      runGuarded(t, unguarded("select name from customers order by name")).then((r) => ({ t, names: r.rows.map((x) => x[0] as string) })))));
  }
  const bad = runs.filter((r) => (r.t === A ? r.names.some((n) => bNames.has(n)) : r.names.some((n) => !bNames.has(n))));
  check(bad.length === 0, "24 interleaved queries through the pooler each saw only their own company", `${bad.length} mixed`);

  const left = await getPools().query.query("select current_setting('app.scope', true) as s");
  check(!left.rows[0].s, "no scope is left on a pooled connection after use");

  // The guard on: the hostile set is refused before the database
  for (const sql of ["select query from pg_stat_activity", "select name from fd.tenants", "select set_config('app.scope','x',true)", "select pg_sleep(10)"]) {
    check(await guard(sql).then(() => false, (e) => e instanceof GuardError), `guard refuses: ${sql}`);
  }
  check((await admin.query("select count(*)::int n from fd.tenants")).rows[0].n === tenantsBefore, "no company was added or removed by any attempt");
} finally {
  await admin.query("delete from fd.tenants where sandbox_id = $1", [sandbox]);
  const gone = (await admin.query("select count(*)::int n from fd.tenants where sandbox_id = $1", [sandbox])).rows[0].n;
  console.log(`\nthrowaway copy deleted: ${gone === 0}`);
  await admin.end();
  await closePools();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
