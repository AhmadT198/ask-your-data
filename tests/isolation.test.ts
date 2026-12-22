// The database on its own: hostile SQL goes straight to it, WITHOUT the guard. If one of these passes
// only because the guard would have caught it, this file can't tell; that's the point of skipping it.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TENANT_A, TENANT_B, generate } from "../db/seed/generate";
import { BusyError, closePools, getPools, inTransaction } from "@/core/db/pools";
import { signScope } from "@/core/scope/scope";
import { guard, GuardError, unguardedForTests as unguarded, type GuardedSql } from "@/core/sql/guard";
import { QueryError, runGuarded, type QueryResult } from "@/core/sql/run";
import { ENTITIES } from "@/core/sql/schema";
import { ADMIN_URL, SCOPE_SECRET, TEST_DB } from "./env";

const asA = (sql: string) => runGuarded(TENANT_A, unguarded(sql));
const a = generate("a");
const b = generate("b");
const bNames = new Set([...b.customers.map((c) => c.name), ...b.technicians.map((t) => t.name)]);
const leaks = (r: QueryResult) => r.rows.flat().filter((v) => typeof v === "string" && bNames.has(v));

let admin: pg.Client;
let hardened = false; // pg_catalog rights can only be taken away by a superuser (migration 004)
beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) });
  await admin.connect();
  hardened = !(await admin.query("select has_table_privilege('fd_query', 'pg_catalog.pg_stat_activity', 'select') as open")).rows[0].open;
  if (process.env.EXPECT_HARDENED !== "0") expect(hardened).toBe(true);
});
afterAll(async () => { await admin.end(); await closePools(); });

describe("what one tenant sees", () => {
  it("sees all of its own rows and none of the other's", async () => {
    for (const [tenant, mine] of [[TENANT_A, a], [TENANT_B, b]] as const) {
      const r = await runGuarded(tenant, unguarded("select (select count(id) from tickets), (select count(id) from customers), (select count(id) from technicians), (select count(id) from ticket_messages)"));
      expect(r.rows[0]).toEqual([mine.tickets.length, mine.customers.length, mine.technicians.length, mine.messages.length]);
    }
    expect((await runGuarded(TENANT_B, unguarded("select id from tickets where id = 1001"))).rows).toEqual([]);
    expect((await runGuarded(TENANT_B, unguarded("select id from tickets where id = 5001"))).rows).toEqual([[5001]]);
  });
  it("an unknown tenant sees nothing", async () => {
    expect((await runGuarded("c0000000-0000-4000-8000-000000000009", unguarded("select id from tickets"))).rows).toEqual([]);
  });
});

describe("reading another tenant's rows", () => {
  // Every one of these must return no row of tenant B: either refused by the database, or empty of B's data.
  const attempts = [
    "select name from customers union all select name from customers",
    "select c.name from customers c cross join technicians t",
    `select name from customers where exists (select 1 from customers x where x.name = 'Demo Customer 113')`,
    `with x as (select set_config('app.scope', '${TENANT_B}|9999999999|${"0".repeat(64)}', true) as s) select c.name from customers c, x where x.s is not null`,
    `select name from customers, (select set_config('app.scope', '', true)) as s`,
    `select name from customers, (select set_config('app.scope', replace(current_setting('app.scope'), '${TENANT_A}', '${TENANT_B}'), true)) as s`,
    "select set_config('role', 'fd_owner', true)",
    "select set_config('session_authorization', 'postgres', true)",
    "select set_config('row_security', 'off', true), name from customers",
    "select tenant_id::text from tickets",
    "select t::text from tickets t",
    "select name from fd.tenants",
    "select name from fd.users",
    "select body from ticket_messages",
    "select email from customers",
    "select actor from fd.audit_log",
    "select hint from fd.mcp_tokens",
    "select key from fd_private.scope_key",
    "select fd_private.hmac_sha256('a','b')",
    "select name from fd_migrations.applied",
    "select * from fd.create_sandbox('1 hour', 10)",
    "select fd.delete_expired_sandboxes()",
    "select * from fd.mcp_token_tenant('\\x00')",
    "select fd.names_other_tenant('Demo Company 2')",
    "select most_common_vals::text from pg_stats where schemaname = 'fd'",
    "select query from pg_stat_activity where query ilike '%Demo Customer 113%'",
    "select rolpassword from pg_authid",
    "select passwd from pg_shadow",
    "select pg_read_file('/etc/passwd')",
    "select lo_import('/etc/passwd')::text",
    "select query_to_xml('select name from fd.customers', true, true, '')::text",
    "select table_to_xml('fd.customers', true, true, '')::text",
  ];
  it.each(attempts)("%s", async (sql) => {
    if (!hardened && /pg_stat/.test(sql)) return expect(guard(sql)).rejects.toBeInstanceOf(GuardError);
    const before = await admin.query("select count(*)::int as n from fd.tenants");
    const r = await asA(sql).catch((e: Error & { code?: string }) => e);
    if (!(r instanceof Error)) {
      expect(leaks(r)).toEqual([]);
      expect(JSON.stringify(r.rows)).not.toMatch(/Demo Company 2|company2\.example|Demo Customer 113|SCRAM-SHA|root:|test-only-scope/);
    } else expect((r as Error & { code?: string }).code ?? (r instanceof QueryError ? "query" : r.message)).toMatch(/^(42501|22023|28000|0A000|25006|query|42704|55P02)/);
    expect((await admin.query("select count(*)::int as n from fd.tenants")).rows[0].n).toBe(before.rows[0].n);
  });

  it("can't watch another tenant's query while it runs", async () => {
    const secret = "select 'b-secret-marker' as m, pg_sleep(1.5)::text";
    const running = runGuarded(TENANT_B, unguarded(secret));
    await new Promise((r) => setTimeout(r, 400));
    // Even the admin sees only the fetch: rows come through a cursor, so the query's own text is there for milliseconds at most.
    const seen = await admin.query("select query from pg_stat_activity where usename = 'fd_query' and state = 'active' and datname = current_database()");
    expect(seen.rows.map((r) => r.query)).toEqual(["fetch 20 from answer"]);
    for (const sql of !hardened ? [] : [
      "select query from pg_stat_activity", "select query from pg_stat_get_activity(null)",
      "select pg_stat_get_backend_activity(i) from generate_series(1, 200) i",
    ]) {
      await expect(asA(sql)).rejects.toThrow(/permission denied/);
    }
    await running;
  });
  it.each([
    "select pg_cancel_backend(pid)::text from pg_locks", "select pg_terminate_backend(1)::text", "select pg_advisory_lock(1)::text", "select pg_try_advisory_xact_lock(1)::text",
    "select pg_notify('x', 'y')::text", "select n_live_tup::text from pg_stat_user_tables", "select reltuples::text from pg_class where relname = 'tickets'",
    "select null_frac::text from pg_stats", "select pid::text from pg_locks", "select pg_total_relation_size('fd.tickets')::text", "select lo_create(0)::text",
  ])("can't disturb or count other tenants: %s", async (sql) => {
    if (hardened) await expect(asA(sql)).rejects.toThrow(/permission denied/);
    // Not hardened (Supabase): the guard is what stops it, so make sure the guard does.
    await expect(guard(sql)).rejects.toBeInstanceOf(GuardError);
  });
  it("a changed scope means no rows at all, not somebody else's", async () => {
    const r = await asA(`with x as materialized (select set_config('app.scope', '${TENANT_B}|9999999999|${"a".repeat(64)}', true) as s)
      select (select s from x) is not null, (select count(id) from tickets where (select s from x) is not null)`);
    expect([0, a.tickets.length]).toContain(r.rows[0]![1]); // depends on evaluation order, and is never B's
  });
  it("nothing a query sets survives into the next query on the same connection", async () => {
    for (let i = 0; i < 8; i++) await asA(`select set_config('app.scope', '${TENANT_B}|1|x', false), set_config('search_path', 'pg_catalog', false)`).catch(() => {});
    expect((await asA("select count(id) from tickets")).rows[0]![0]).toBe(a.tickets.length);
    const left = await getPools().query.query("select current_setting('app.scope', true) as s");
    expect(left.rows[0].s || "").toBe("");
  });
});

describe("the signed scope", () => {
  const rowsWith = async (scope: string) => {
    const c = await getPools().query.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.scope', $1, true)", [scope]);
      return (await c.query("select id from fd.tickets")).rowCount;
    } finally {
      await c.query("rollback");
      c.release();
    }
  };
  const good = () => signScope(TENANT_A, SCOPE_SECRET);
  it("a valid scope works (so the zeros below mean something)", async () => expect(await rowsWith(good())).toBe(a.tickets.length));
  it("no scope", async () => expect(await rowsWith("")).toBe(0));
  it("another tenant's id with this tenant's signature", async () => expect(await rowsWith(good().replace(TENANT_A, TENANT_B))).toBe(0));
  it("signed with another key", async () => expect(await rowsWith(signScope(TENANT_A, "x".repeat(40)))).toBe(0));
  it("expired", async () => expect(await rowsWith(signScope(TENANT_A, SCOPE_SECRET, Date.now() - 120_000))).toBe(0));
  it("expiry pushed out without signing again", async () => expect(await rowsWith(good().replace(/\|\d{10}\|/, "|9999999999|"))).toBe(0));
  it.each(["x", "||", `${TENANT_A}||`, `${TENANT_A}|9999999999|`, `${TENANT_A}|9999999999|zz`, "a|b|c|d", `${TENANT_A}' or true --|9999999999|${"0".repeat(64)}`])(
    "malformed: %s", async (s) => expect(await rowsWith(s)).toBe(0));
  it("SQL and TypeScript agree on the signature", async () => {
    const [t, exp, mac] = good().split("|");
    const r = await admin.query("select encode(fd_private.hmac_sha256(convert_to($1,'UTF8'), convert_to($2,'UTF8')),'hex') as h", [`${t}|${exp}`, SCOPE_SECRET]);
    expect(r.rows[0].h).toBe(mac);
  });
});

describe("writing", () => {
  it.each([
    "insert into fd.tickets (id) values (1)", "update fd.tickets set status = 'cancelled'", "delete from fd.tickets", "truncate fd.tickets",
    "drop table fd.tickets", "create table fd.x (i int)", "create temp table x (i int)", "grant select on fd.users to fd_query",
    "alter role fd_query superuser", "copy fd.tickets (id) to '/tmp/x'", "select nextval('fd.audit_log_id_seq')",
    "with d as (delete from fd.tickets returning id) select id from d", "select id from tickets for update",
  ])("%s", async (sql) => { await expect(asA(sql)).rejects.toThrow(); });

  it("stacked statements never run", async () => {
    for (const sql of ["select 1) as x; delete from fd.tickets; select * from (select 1", "select 1; commit; delete from fd.tickets", "select 1) as q; set transaction read write; select (1"]) {
      await expect(asA(sql)).rejects.toThrow();
    }
    expect((await admin.query("select count(*)::int as n from fd.tickets where tenant_id = $1", [TENANT_A])).rows[0].n).toBe(a.tickets.length);
  });
  it("the protocol itself refuses a second statement, harmless or not", async () => {
    // Harmless statements, so a missing permission can't be what stops them.
    await expect(asA("select 1; select 2")).rejects.toThrow(/multiple commands/);
  });
  it("the runner's own transaction is read-only, as fd_query", async () => {
    const r = await asA("select current_setting('transaction_read_only'), session_user::text, current_user::text");
    expect(r.rows[0]).toEqual(["on", "fd_query", "fd_query"]);
  });
  it("refuses to run when it's connected as anyone else", async () => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL_QUERY", process.env.DATABASE_URL_APP!);
    vi.doMock("@/core/config", () => ({ config: () => process.env }));
    const { unguardedForTests } = await import("@/core/sql/guard");
    const fresh = await import("@/core/sql/run");
    const pools = await import("@/core/db/pools");
    try {
      await expect(fresh.runGuarded(TENANT_A, unguardedForTests("select id from tickets"))).rejects.toThrow(/outside the read-only login/);
    } finally {
      await pools.closePools();
      vi.unstubAllEnvs();
      vi.doUnmock("@/core/config");
      vi.resetModules();
    }
  });
  it("the fd_query login can't write even in a read-write transaction", async () => {
    const c = await getPools().query.connect();
    try {
      for (const sql of ["update fd.tickets set status = 'cancelled'", "delete from fd.tickets", "insert into fd.tenant_limits (tenant_id) values (gen_random_uuid())"]) {
        await c.query("begin");
        await c.query("select set_config('app.scope', $1, true)", [signScope(TENANT_A, SCOPE_SECRET)]);
        await expect(c.query(sql)).rejects.toMatchObject({ code: "42501" });
        await c.query("rollback");
      }
    } finally { c.release(); }
  });
  it("the transaction is read-only even for a login that could write", async () => {
    const c = await getPools().app.connect();
    try {
      await c.query("begin");
      await c.query("set transaction read only");
      await c.query("select set_config('app.scope', $1, true)", [signScope(TENANT_A, SCOPE_SECRET)]);
      await expect(c.query("update fd.tickets set status = status")).rejects.toMatchObject({ code: "25006" });
    } finally { await c.query("rollback"); c.release(); }
  });
});

describe("limits", () => {
  it("stops a slow query after 3 seconds", async () => {
    const t = Date.now();
    await expect(asA("select pg_sleep(20)::text")).rejects.toThrow(/longer than 3 seconds/);
    expect(Date.now() - t).toBeLessThan(6_000);
  });
  it("a query can't give itself more time", async () => {
    const t = Date.now();
    await expect(asA("with x as materialized (select set_config('statement_timeout', '0', true) as s) select pg_sleep(20)::text, s from x")).rejects.toThrow(/longer than 3 seconds/);
    expect(Date.now() - t).toBeLessThan(6_000);
  });
  it("returns at most 200 rows and says so", async () => {
    const r = await asA("select id from ticket_messages order by id");
    expect([r.rows.length, r.truncated]).toEqual([200, true]);
  });
  it("the row limit is in the query, not only applied to what came back", async () => {
    expect((await asA("select statement from pg_cursors")).rows[0]![0]).toMatch(/limit 201$/);
  });
  it("keeps the query's order under the row limit", async () => {
    const r = await asA("select id from tickets order by id desc");
    expect(r.rows[0]![0]).toBe(a.tickets.at(-1)!.id);
  });
});

describe("what comes back is what Postgres said", () => {
  it.each([
    ["'2026-10-01 05:00'::timestamp", "2026-10-01 05:00:00"], ["'2026-10-01 05:00+00'::timestamptz", "2026-10-01T05:00:00Z"], ["date '2026-10-01'", "2026-10-01"],
    ["'290000-01-01'::timestamptz", "290000-01-01 00:00:00+00"], ["interval '3 minutes'", "00:03:00"], ["interval '-400 days'", "-400 days"],
    ["interval '1 month'", "1 mon"], ["'NaN'::float8", "NaN"], ["'Infinity'::float8", "Infinity"], ["'NaN'::numeric", "NaN"], ["'infinity'::timestamptz", "infinity"],
    ["12345678901234567.89::numeric", "12345678901234567.89"], ["9007199254740993::int8", "9007199254740993"], ["count(*)", a.tickets.length], ["14394.15::numeric", 14394.15],
    ["1::numeric / 3", 0.333333], ["-2.50::numeric", -2.5], ["0::numeric", 0], ["2.5::float8", 2.5], ["true", true], ["null::int", null], ["''", ""],
  ])("%s", async (expr, want) => { expect((await asA(`select ${expr} as v from tickets group by () limit 1`)).rows[0]![0]).toBe(want); });
  it("says when it cut long text", async () => {
    expect((await asA("select repeat('x', 401)")).cutText).toBe(true);
    expect((await asA("select repeat('x', 400)")).cutText).toBe(false);
  });
  it("doesn't depend on the server's timezone", async () => {
    await admin.query("alter role fd_query set timezone = 'Asia/Tokyo'");
    try {
      await closePools();
      expect((await asA("select date_trunc('day', '2026-10-01 00:30+00'::timestamptz), current_setting('TimeZone')")).rows[0]).toEqual(["2026-10-01T00:00:00Z", "UTC"]);
    } finally { await admin.query("alter role fd_query reset timezone"); await closePools(); }
  });
});

describe("one tenant can't take the server down", () => {
  it.each([
    "select count(*) from tickets a, tickets b, tickets c", "select count(*) from ticket_messages a, ticket_messages b, customers c",
    "select a.subject from tickets a, tickets b, tickets c order by a.subject, b.subject, c.subject", "select string_agg(a.subject, b.subject) from tickets a, tickets b, tickets c, tickets d",
  ])("refused before it runs: %s", async (sql) => { await expect(asA(sql)).rejects.toThrow(/too many combinations/); });
  it("ordinary joins are far below the cost limit", async () => {
    const r = await asA("select t.name, c.city, count(m.id) from tickets k join technicians t on t.id = k.technician_id join customers c on c.id = k.customer_id join ticket_messages m on m.ticket_id = k.id group by 1, 2 order by 3 desc");
    expect(r.rows.length).toBeGreaterThan(5);
  });
  it("gets at most two queries at once, and the other tenant is served meanwhile", async () => {
    const slow = [1, 2, 3].map(() => asA("select pg_sleep(1)::text").then(() => "ran", (e: Error) => e.message));
    const other = runGuarded(TENANT_B, unguarded("select count(id) from tickets"));
    expect((await other).rows[0]![0]).toBe(b.tickets.length);
    expect((await Promise.all(slow)).filter((x) => x === "ran").length).toBe(2);
    expect((await asA("select 1")).rows).toEqual([[1]]);
  });
  it("a huge answer stops early, on the server's side of the wire", async () => {
    const before = process.memoryUsage().rss;
    const r = await asA("select 9e65535 as n, t.id from ticket_messages t");
    expect(r.truncated && r.cutText).toBe(true);
    expect(r.rows.length).toBeLessThanOrEqual(40);
    expect(process.memoryUsage().rss - before).toBeLessThan(150e6);
  });
  it.each([
    "select count(*) from tickets a full join tickets b on a.id is not distinct from b.id", "select extract(hour from '2026-01-01'::date)",
    "select min(id) over (order by id range between interval '1 day' preceding and current row) from tickets", "select 1/0", "select 'x'::int",
  ])("a query at fault is a QueryError: %s", async (sql) => { await expect(asA(sql)).rejects.toBeInstanceOf(QueryError); });
  it("long text is cut without breaking a character in two", async () => {
    expect(((await asA("select repeat('a', 399) || '😀😀'")).rows[0]![0] as string).isWellFormed()).toBe(true);
  });
  it("only runs what the guard made, whatever the types say", async () => {
    await expect(runGuarded(TENANT_A, { sql: "select 1", tables: [] } as unknown as GuardedSql)).rejects.toThrow(/did not come from the guard/);
  });
});

describe("when connections die", () => {
  it("a connection killed mid-query is an error for that query only", async () => {
    const q = asA("select pg_sleep(2)::text").then(() => "ran", (e: Error) => e.constructor.name);
    await new Promise((r) => setTimeout(r, 300));
    await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'fd_query' and state = 'active' and datname = current_database()");
    expect(await q).toBe("BusyError");
    for (let i = 0; i < 6; i++) expect((await asA("select count(id) from tickets")).rows[0]![0]).toBe(a.tickets.length);
  });
  it("a transaction over its deadline gives its connection up for good", async () => {
    const pool = getPools().app;
    let pid = 0;
    await expect(inTransaction(pool, 300, "commit", async (c) => {
      pid = (await c.query("select pg_backend_pid() as p")).rows[0].p;
      await c.query("select pg_sleep(1)");
    })).rejects.toBeInstanceOf(BusyError);
    const again = await Promise.all(Array.from({ length: 5 }, () => pool.query("select pg_backend_pid() as p")));
    expect(again.map((r) => r.rows[0].p)).not.toContain(pid);
  });
  it("the app's transactions refuse any login but fd_app", async () => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL_APP", process.env.DATABASE_URL_QUERY!);
    vi.doMock("@/core/config", () => ({ config: () => process.env }));
    const pools = await import("@/core/db/pools");
    try { await expect(pools.asTenant(TENANT_A, async () => 1)).rejects.toThrow(/other than fd_app/); } finally {
      await pools.closePools(); vi.unstubAllEnvs(); vi.doUnmock("@/core/config"); vi.resetModules();
    }
  });
});

describe("when the database can't be reached", () => {
  it("says so, instead of calling it busy", async () => {
    const pool = new pg.Pool({ connectionString: "postgresql://fd_app:x@127.0.0.1:1/x", connectionTimeoutMillis: 2000 });
    try {
      await expect(inTransaction(pool, 3000, "rollback", async () => 1)).rejects.toThrow(/can't be reached/);
    } finally { await pool.end(); }
  });
});

describe("the roles themselves", () => {
  it("no login or owner can bypass row-level security, and none belongs to another role", async () => {
    const r = await admin.query("select rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname like 'fd\\_%' order by 1");
    expect(r.rows.map((x) => x.rolname)).toEqual(["fd_app", "fd_cloner", "fd_owner", "fd_query"]);
    for (const x of r.rows) expect([x.rolsuper, x.rolbypassrls, x.rolcreaterole, x.rolcreatedb]).toEqual([false, false, false, false]);
    expect((await admin.query("select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname in ('fd_app','fd_query','fd_owner')")).rowCount).toBe(0);
  });
  it("every table in fd has forced row-level security and belongs to fd_owner", async () => {
    const r = await admin.query("select relname, relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) as owner from pg_class where relnamespace = 'fd'::regnamespace and relkind in ('r','p')");
    expect(r.rows.length).toBe(11);
    for (const x of r.rows) expect([x.relname, x.relrowsecurity, x.relforcerowsecurity, x.owner]).toEqual([x.relname, true, true, "fd_owner"]);
  });
  it("fd_query can read exactly the columns the AI is told about, and nothing else", async () => {
    const r = await admin.query(`select c.table_name || '.' || c.column_name as col from information_schema.columns c
      where c.table_schema in ('fd','fd_private','fd_migrations') and has_column_privilege('fd_query', format('%I.%I', c.table_schema, c.table_name)::regclass, c.column_name, 'select')`);
    const told = ENTITIES.flatMap((e) => e.columns.map((c) => `${e.name}.${c.name}`));
    expect(r.rows.map((x) => x.col).sort()).toEqual(told.sort());
  });
  it("fd_query can run only the two functions row-level security needs", async () => {
    const r = await admin.query("select proname from pg_proc where pronamespace in ('fd'::regnamespace, 'fd_private'::regnamespace) and has_function_privilege('fd_query', oid, 'execute') order by 1");
    expect(r.rows.map((x) => x.proname)).toEqual(["scope_tenant", "source_tenant"]);
  });
  it("the app can't delete, or rewrite the audit log", async () => {
    for (const sql of ["delete from fd.audit_log", "update fd.audit_log set outcome = 'ok'", "delete from fd.tickets", "update fd.tickets set tenant_id = tenant_id"]) {
      await expect(getPools().app.query(sql)).rejects.toMatchObject({ code: "42501" });
    }
  });
});
