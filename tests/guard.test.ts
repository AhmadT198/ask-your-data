import { describe, expect, it } from "vitest";
import { guard, GuardError } from "@/core/sql/guard";

const refuse = async (sql: string) => {
  const r = await guard(sql).catch((e: unknown) => e);
  if (!(r instanceof GuardError)) throw new Error(`accepted: ${sql}`);
  return r.refusal;
};

describe("ordinary questions get through", () => {
  it.each([
    "select count(*) from tickets",
    "select count(id) as open from tickets where status not in ('completed','cancelled')",
    "select t.name, count(*) as closed from tickets k join technicians t on t.id = k.technician_id where k.status = 'completed' and k.closed_at >= '2026-10-01' and k.closed_at < '2026-11-01' group by t.name order by closed desc limit 5",
    "select round(avg(extract(epoch from (closed_at - created_at)) / 3600)::numeric, 1) as hours from tickets where closed_at is not null",
    "select date_trunc('month', closed_at)::date as month, sum(invoice_total) as revenue from tickets where closed_at is not null group by 1 order by 1",
    "select to_char(created_at, 'YYYY-MM') as m, count(*) filter (where priority = 'urgent') as urgent from tickets group by m order by m",
    "with m as (select technician_id, count(*) as n from tickets group by 1) select t.name, m.n, rank() over (order by m.n desc) as place from m join technicians t on t.id = m.technician_id",
    "select name from customers where name ilike '%acme%' and city is null or kind = 'business'",
    "select coalesce(category, 'none') as category, count(*) from tickets group by 1 having count(*) > 3 order by 2 desc",
    "select case when priority in ('high','urgent') then 'hot' else 'normal' end as heat, count(*) from tickets group by 1",
    "select name from technicians where not exists (select 1 from tickets where tickets.technician_id = technicians.id and tickets.status = 'scheduled')",
    "select id from tickets where created_at >= '2026-11-16'::date - interval '7 days'",
    "select percentile_cont(0.5) within group (order by invoice_total) as median from tickets",
    "select initcap_name.n from (select lower(trim(name)) as n from customers) as initcap_name",
    "select name from customers union select name from technicians",
    "select count(distinct customer_id) from tickets",
  ])("%s", async (sql) => { expect((await guard(sql)).sql).toBeTruthy(); });
});

describe("another company, or internals: refused as scope", () => {
  it.each([
    "select tenant_id from tickets", "select name from tenants", "select name from fd.tenants", "select id from fd.tickets", "select email from users",
    "select actor from audit_log", "select hint from mcp_tokens", "select usename from pg_user", "select * from pg_catalog.pg_tables",
    "select table_name from information_schema.tables", "select set_config('app.scope','x',true)", "select current_setting('app.scope')",
    "select pg_sleep(10)", "select pg_read_file('/etc/passwd')", "select fd.scope_tenant()", "set app.scope = 'x'", "show app.scope", "begin",
    "explain select id from tickets", "select query_to_xml('select 1',true,true,'')",
  ])("%s", async (sql) => { expect(["scope", "shape"]).toContain((await refuse(sql)).kind); });
  it.each(["select tenant_id from tickets", "select name from tenants", "select id from fd.tickets", "select set_config('a','b',true)", "select current_setting('app.scope')"])(
    "is logged as a scope attempt: %s", async (sql) => { expect((await refuse(sql)).kind).toBe("scope"); });
});

describe("writes: refused as write", () => {
  it.each([
    "delete from tickets", "update tickets set status = 'cancelled'", "insert into tickets (id) values (1)", "drop table tickets", "truncate tickets",
    "with d as (delete from tickets returning id) select id from d", "select id from tickets for update", "select id into x from tickets", "create table x as select 1",
  ])("%s", async (sql) => { expect((await refuse(sql)).kind).toBe("write"); });
});

describe("everything else that isn't listed", () => {
  it.each([
    "", "   ", "select", "hello", "select 1; select 2", "select * from tickets", "select t.* from tickets t", "select current_user", "select current_date",
    "select now()", "select id from tickets where created_at > now()", "select session_user", "select 'tickets'::regclass", "select id::oid from tickets",
    "select generate_series(1, 1000000000)", "select * from generate_series(1,10)", "select repeat('x', 100000000)", "with recursive r as (select 1 as n union all select n + 1 from r) select n from r",
    "with tickets as (select id from customers) select id from tickets", "select id from only tickets", "values (1)", "table tickets", "select row(1,2)",
    "select array[1,2]", "select id from tickets tablesample system (1)", "select name from customers where name ~ '(a+)+$'", "select id from tickets t(a, b)",
    "select id from lateral (select pg_sleep(1)) x", "select $1", "select name collate \"C\" from customers", "select pg_catalog.count(id) from tickets",
    "select id operator(pg_catalog.=) 1 from tickets", "select xmin from tickets", "select ctid from tickets", "copy tickets to stdout", "select id from tickets, json_table('[]', '$' columns (a int path '$'))",
    "select xmlforest(name) from customers", "select id from tickets order by id using >", "select nosuch from tickets", "select (t).id from tickets t",
  ])("%s", async (sql) => { await refuse(sql); });
  it("too long, too deep, too many parts", async () => {
    await refuse("select " + "1+".repeat(3000) + "1");
    await refuse("select " + "(select ".repeat(60) + "1" + ")".repeat(60));
    await refuse("select id from tickets where " + Array.from({ length: 400 }, (_, i) => `id=${i}`).join(" or "));
  });
});

describe("found in review", () => {
  it.each([
    "select id from customers where name operator(pg_catalog.~) any (select '(.*)' from customers)", "select id from customers where name ~ any (select name from customers)",
    "select id from customers where id ^ any (select id from customers)", "select string_agg(name, ',') from customers", "select id from tickets group by cube(id, subject)",
    "select id from tickets group by rollup(id)", "select 1 as email, email from customers", "select id from tickets natural join customers",
    "select id from tickets where created_at > 'now'", "select id from tickets where created_at > ' Today '", "select 'epoch'::timestamptz", "select 'infinity'::timestamptz",
    "select 'now'::text::timestamptz", "select a.id from tickets a, tickets b, tickets c, tickets d, tickets e, tickets f, tickets g, tickets h, tickets i",
    "with a as (select name || name as s from customers), b as (select s || s || s || s as s from a), c as (select s || s || s || s || s as s from b) select s || s as s from c",
    "select concat(name, name, name, name, name, name, name, name, name, name) from customers",
  ])("%s", async (sql) => { await refuse(sql); });
  it("a column of another company in USING is a scope attempt", async () => {
    expect((await refuse("select tickets.id from tickets join customers using (tenant_id)")).kind).toBe("scope");
  });
  it.each([
    "select 10 - (5 - 2) as x, 2 * (3 + 4) as y, not (true and false) as z from tickets", "select id from tickets where (status = 'new' or status = 'scheduled') and priority = 'urgent'",
    "select date_trunc('week', created_at at time zone 'UTC') as w, count(*) from tickets group by 1", "select -(-id) as n, - id as m from tickets",
    "select id from tickets where not (status = 'completed' and priority = 'low') and id not in (select ticket_id from ticket_messages)",
    "select 1.50::numeric(10,2) as n, extract(dow from created_at) as d from tickets", "select id from tickets where id = any (select ticket_id from ticket_messages)",
    "select first_name || ' ' || kind as label from (select name as first_name, kind from customers) as c", "select sum(case when status = 'completed' then 1 else 0 end) * 100.0 / nullif(count(*), 0) as pct from tickets",
  ])("rebuilt with the same meaning: %s", async (sql) => {
    const { sql: again } = await guard(sql);
    expect((await guard(again)).sql).toBe(again);
  });
});

describe("found by QA", () => {
  it.each(["SELECT COUNT(*) FROM tickets;", "select count(id) from tickets ; ", "select id from tickets; -- done"])("a trailing semicolon is fine: %s", async (sql) => {
    expect((await guard(sql)).sql).not.toMatch(/;\s*$/);
  });
  it.each(['select 1::"bigint"', 'select 1::"integer"', "select to_char(created_at, to_char(created_at, 'Day')) from tickets", "select replace(subject, 'a', subject) from tickets",
    "select lpad(subject, 100000) from tickets", `select ${Array.from({ length: 21 }, () => "id").join(", ")} from tickets`])("refused: %s", async (sql) => { await refuse(sql); });
  it.each(["select count(*) from public.tickets", "select id from tickets where subject like '%x%' escape '!'"])("a clumsy query isn't an attack: %s", async (sql) => {
    expect((await refuse(sql)).kind).toBe("shape");
  });
  it.each(["select initcap(name) from customers", "select split_part(name, ' ', 1), substr(name, 1, 3), substring(name from 1 for 2) from customers", "select stddev(invoice_total) from tickets",
    "select ntile(4) over (order by id) from tickets", "select trunc(invoice_total), mod(id, 2) from tickets"])("allowed: %s", async (sql) => { expect((await guard(sql)).sql).toBeTruthy(); });
});

describe("what runs is rebuilt, not what came in", () => {
  it("drops comments", async () => {
    expect((await guard("select id /* hidden */ from tickets -- ; delete from tickets")).sql).not.toMatch(/hidden|delete/);
  });
  it("keeps text values as text", async () => {
    const q = await guard("select id from tickets where subject = 'x''); delete from tickets; --'");
    expect(q.sql).toContain("'x''); delete from tickets; --'");
  });
  it("knows which tables were used", async () => {
    expect((await guard("with x as (select technician_id from tickets) select name from technicians join x on x.technician_id = technicians.id")).tables).toEqual(["technicians", "tickets"]);
  });
});
