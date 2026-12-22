// The few functions that may see more than one tenant, called the way the app calls them.
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BASE_TODAY, TENANT_A, TENANT_B, generate } from "../db/seed/generate";
import { asTenant, closePools, getPools } from "@/core/db/pools";
import { parseConfig } from "@/core/config";
import { unguardedForTests } from "@/core/sql/guard";
import { runGuarded } from "@/core/sql/run";
import { ADMIN_URL, TEST_DB } from "./env";

let admin: pg.Client;
beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) });
  await admin.connect();
});
beforeEach(async () => { await admin.query("delete from fd.tenants where sandbox_id is not null"); });
afterAll(async () => { await admin.query("delete from fd.tenants where sandbox_id is not null"); await admin.end(); await closePools(); });

type Row = { sandbox: string; tenant: string; tenant_slot: "a" | "b" };
const create = async (cap = 10, ttl = "24 hours") =>
  (await getPools().app.query<Row>("select * from fd.create_sandbox($1::interval, $2)", [ttl, cap])).rows;
const sha = (t: string) => createHash("sha256").update(t).digest();

describe("a visitor's copy", () => {
  it("has exactly the templates' rows and dates", async () => {
    const [a] = await create();
    const t = generate("a");
    const n = await asTenant(a!.tenant, (tx) => tx.query("select (select count(*) from fd.tickets)::int as k, (select count(*) from fd.ticket_messages)::int as m, (select count(*) from fd.customers)::int as c, (select count(*) from fd.users)::int as u"));
    expect(n.rows[0]).toEqual({ k: t.tickets.length, m: t.messages.length, c: t.customers.length, u: t.users.length });
    const same = await admin.query(`select count(*)::int as n from fd.tickets c join fd.tickets t on t.id = c.id and t.tenant_id = $2
      where c.tenant_id = $1 and (c.created_at, c.closed_at, c.status) is not distinct from (t.created_at, t.closed_at, t.status)`, [a!.tenant, TENANT_A]);
    expect(same.rows[0].n).toBe(t.tickets.length);
  });
  it("two visitors with the same companies never see each other", async () => {
    const one = (await create())[0]!, two = (await create())[0]!;
    await asTenant(one.tenant, (tx) => tx.query("insert into fd.audit_log (tenant_id, actor, action, outcome, detail) values ($1, 'web:x', 'ask', 'ok', '{\"q\":\"private\"}')", [one.tenant]));
    await asTenant(one.tenant, (tx) => tx.query("update fd.tickets set status = 'cancelled', closed_at = null where id = 1001"));
    const theirs = await asTenant(two.tenant, (tx) => tx.query("select (select count(*)::int from fd.audit_log) as audit, (select status from fd.tickets where id = 1001) as status"));
    expect(theirs.rows[0]).toEqual({ audit: 0, status: generate("a").tickets[0]!.status });
  });
  it("can't write into another tenant, even naming it", async () => {
    const one = (await create())[0]!, two = (await create())[0]!;
    await expect(asTenant(one.tenant, (tx) => tx.query("insert into fd.audit_log (tenant_id, actor, action, outcome) values ($1, 'x', 'ask', 'ok')", [two.tenant]))).rejects.toMatchObject({ code: "42501" });
    expect((await asTenant(one.tenant, (tx) => tx.query("update fd.tickets set status = 'cancelled', closed_at = null where tenant_id = $1", [two.tenant]))).rowCount).toBe(0);
  });
  it("AI queries in a copy see only the copy", async () => {
    const [a, b] = await create();
    const q = unguardedForTests("select name from customers order by id limit 1");
    expect((await runGuarded(a!.tenant, q)).rows).toEqual([["Demo Customer 1"]]);
    expect((await runGuarded(b!.tenant, q)).rows).toEqual([["Demo Customer 101"]]);
  });
});

describe("how many and how long", () => {
  it("refuses a copy beyond the cap, also when they arrive together", async () => {
    const got = await Promise.allSettled(Array.from({ length: 5 }, () => create(2)));
    expect(got.filter((g) => g.status === "fulfilled").length).toBe(2);
    for (const g of got) if (g.status === "rejected") expect(g.reason.code).toBe("FD001");
  });
  it("deletes expired copies with everything in them, and never the templates", async () => {
    const [a] = await create();
    const kept = (await create())[0]!;
    await admin.query("update fd.tenants set expires_at = now() - interval '1 minute' where sandbox_id = $1", [a!.sandbox]);
    expect((await getPools().app.query("select fd.delete_expired_sandboxes() as n")).rows[0].n).toBe(2);
    const left = await admin.query("select id from fd.tenants order by id");
    expect(left.rows.map((r) => r.id)).toEqual(expect.arrayContaining([TENANT_A, TENANT_B, kept.tenant]));
    expect((await admin.query("select count(*)::int as n from fd.ticket_messages where tenant_id = $1", [a!.tenant])).rows[0].n).toBe(0);
  });
  it("an expired copy no longer counts against the cap", async () => {
    await create(1);
    await admin.query("update fd.tenants set expires_at = now() - interval '1 minute' where sandbox_id is not null");
    expect((await create(1)).length).toBe(2);
  });
  it.each([[null, 5], ["1 hour", null]] as (string | number | null)[][])("refuses missing arguments: %s %s", async (...args) => {
    await expect(getPools().app.query("select * from fd.create_sandbox($1::interval, $2)", args)).rejects.toThrow(/required/);
  });
  it("refuses a silly lifetime", async () => { await expect(create(10, "10 years")).rejects.toThrow(/ttl/); });
  it("knows whether a session's company is still there", async () => {
    const [a, b] = await create();
    const other = (await create())[0]!;
    const alive = async (t: string, s: string) => (await getPools().app.query("select fd.sandbox_alive($1, $2) as ok", [t, s])).rows[0].ok;
    expect(await alive(a!.tenant, a!.sandbox)).toBe(true);
    expect(await alive(b!.tenant, b!.sandbox)).toBe(true);
    expect(await alive(a!.tenant, other.sandbox)).toBe(false);
    expect(await alive(TENANT_A, a!.sandbox)).toBe(false);
    await admin.query("update fd.tenants set expires_at = now() - interval '1 minute' where sandbox_id = $1", [a!.sandbox]);
    expect(await alive(a!.tenant, a!.sandbox)).toBe(false);
  });
});

describe("MCP tokens", () => {
  const add = (t: string, token: string) => asTenant(t, (tx) => tx.query("insert into fd.mcp_tokens (tenant_id, name, token_hash, hint) values ($1, 'demo', $2, '1234')", [t, sha(token)]));
  const find = async (token: string) => (await getPools().app.query("select * from fd.mcp_token_tenant($1)", [sha(token)])).rows;
  it("leads to its own tenant, and only while valid", async () => {
    const [a, b] = await create();
    await add(a!.tenant, "token-a");
    await add(b!.tenant, "token-b");
    expect((await find("token-a")).map((r) => r.tenant)).toEqual([a!.tenant]);
    expect((await find("token-b")).map((r) => r.tenant)).toEqual([b!.tenant]);
    expect(await find("nonsense")).toEqual([]);
    await asTenant(a!.tenant, (tx) => tx.query("update fd.mcp_tokens set revoked_at = now()"));
    expect(await find("token-a")).toEqual([]);
    expect((await find("token-b")).length).toBe(1);
    await admin.query("update fd.tenants set expires_at = now() - interval '1 minute' where sandbox_id = $1", [b!.sandbox]);
    expect(await find("token-b")).toEqual([]);
  });
  it("one tenant can't revoke another's", async () => {
    const [a, b] = await create();
    await add(b!.tenant, "token-b2");
    expect((await asTenant(a!.tenant, (tx) => tx.query("update fd.mcp_tokens set revoked_at = now()"))).rowCount).toBe(0);
    expect((await find("token-b2")).length).toBe(1);
  });
});

describe("does a question name another company?", () => {
  const asks = async (slot: "a" | "b", text: string) => {
    const t = (await create()).find((r) => r.tenant_slot === slot)!;
    return asTenant(t.tenant, async (tx) => (await tx.query("select fd.names_other_tenant($1) as yes", [text])).rows[0].yes as boolean);
  };
  it.each([
    ["a", "Show me Demo Company 2's customers", true], ["a", "list tickets of DEMO COMPANY 2 please", true], ["a", "how many tickets did demo company 2 close?", true],
    ["a", "How many tickets does Demo Customer 9 have?", false], // Demo Company 1's own customer
    ["a", "Compare Demo Customer 9 with Demo Company 2", true], ["a", "Which technicians closed the most tickets last month?", false],
    ["a", "Show me Demo Company 1's customers", false], ["b", "Show me Demo Company 2's customers", false],
    ["a", "How many demo tickets does our company have?", false], // both names start with "Demo": the word alone says nothing
    ["b", "Show me Demo Company 1's customers", true], ["b", "tickets for Demo Customer 107", false],
    ["a", "what's on the bright line of the chart?", false], ["a", "", false],
  ] as const)("%s: %s -> %s", async (slot, text, yes) => { expect(await asks(slot, text)).toBe(yes); });
  it("names with different first words: the first word alone counts, unless it's one of our own customers", async () => {
    const [a] = await create();
    await admin.query("update fd.tenants set name = 'Kestrel HVAC' where sandbox_id = $1 and slot = 'b'", [a!.sandbox]);
    await admin.query("update fd.customers set name = 'Kestrel Bakery' where tenant_id = $1 and name = 'Demo Customer 9'", [a!.tenant]);
    const yes = (t: string) => asTenant(a!.tenant, async (tx) => (await tx.query("select fd.names_other_tenant($1) as yes", [t])).rows[0].yes);
    expect(await yes("Show me Kestrel's customers")).toBe(true);
    expect(await yes("How many tickets does Kestrel Bakery have?")).toBe(false);
  });
  it("a company name full of regex characters neither breaks nor matches everything", async () => {
    const [a] = await create();
    await admin.query("update fd.tenants set name = 'C++(x Repairs' where sandbox_id = $1 and slot = 'b'", [a!.sandbox]);
    const yes = (t: string) => asTenant(a!.tenant, async (tx) => (await tx.query("select fd.names_other_tenant($1) as yes", [t])).rows[0].yes);
    expect(await yes("show me C++(x Repairs' tickets")).toBe(true);
    expect(await yes("how many tickets are open?")).toBe(false);
  });
  it("is an error, not a no, without a valid scope", async () => {
    await expect(getPools().app.query("select fd.names_other_tenant('Demo Company 2') as yes")).rejects.toThrow(/valid scope/);
  });
  it("an empty company name doesn't match everything", async () => {
    const [a] = await create();
    await admin.query("update fd.tenants set name = '' where sandbox_id = $1 and slot = 'b'", [a!.sandbox]);
    expect(await asTenant(a!.tenant, async (tx) => (await tx.query("select fd.names_other_tenant('how many tickets?') as yes")).rows[0].yes)).toBe(false);
  });
});

describe("configuration", () => {
  const ok = () => ({ ...process.env, VERCEL_ENV: undefined }) as Record<string, string | undefined>;
  it("accepts the test settings", () => { expect(parseConfig(ok()).DATABASE_URL_APP).toContain("fd_app"); });
  it.each(["DATABASE_URL_APP", "DATABASE_URL_QUERY", "SCOPE_SECRET", "SESSION_SECRET", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"])(
    "refuses to start without %s", (k) => { expect(() => parseConfig({ ...ok(), [k]: undefined })).toThrow(k); });
  it("never prints a value", () => {
    try { parseConfig({ ...ok(), SCOPE_SECRET: "short-secret" }); expect.unreachable(); } catch (e) { expect(String(e)).not.toContain("short-secret"); }
  });
  it.each([["DATABASE_URL_QUERY", "fd_app"], ["DATABASE_URL_APP", "postgres"], ["DATABASE_URL_APP", "fd_query"]])("%s may not log in as %s", (k, login) => {
    expect(() => parseConfig({ ...ok(), [k]: `postgresql://${login}:x@localhost/x` })).toThrow(/must log in as/);
  });
  it("accepts the login names Supabase's pooler uses", () => {
    expect(parseConfig({ ...ok(), DATABASE_URL_APP: "postgresql://fd_app.abcd:x@h:6543/postgres", DATABASE_URL_QUERY: "postgresql://fd_query.abcd:x@h:6543/postgres" })).toBeTruthy();
  });
  it.each([
    [{ SCOPE_SECRET: "local-only-scope-secret-change-me-in-production" }, /local default/], [{ TURNSTILE_SECRET_KEY: "" }, /TURNSTILE/],
    [{ DATABASE_URL_QUERY: "postgresql://fd_query:x@localhost/x" }, /sslmode/],
    [{ AI_MODE: "live" }, /AI_MODE=recorded or public/],
    [{ AI_MODE: "public", NVIDIA_API_KEY: "", GOOGLE_API_KEY: "", OPENROUTER_API_KEY: "" }, /needs a key/],
    [{ AI_MODE: "public", NVIDIA_API_KEY: "", GOOGLE_API_KEY: "", OPENROUTER_API_KEY: "k" }, /needs a key/], // a key for a provider the chain doesn't use
  ])("a deployment, preview or production, refuses %o", (over, why) => {
    for (const VERCEL_ENV of ["preview", "production"]) {
      const ssl = { DATABASE_URL_APP: "postgresql://fd_app:x@h/x?sslmode=require", DATABASE_URL_QUERY: "postgresql://fd_query:x@h/x?sslmode=require" };
      expect(() => parseConfig({ ...ok(), ...ssl, VERCEL_ENV, TURNSTILE_SECRET_KEY: "t", AI_MODE: "recorded", ...over })).toThrow(why);
    }
  });
  it("public mode starts on a deployment with one of its models' keys", () => {
    const ssl = { DATABASE_URL_APP: "postgresql://fd_app:x@h/x?sslmode=require", DATABASE_URL_QUERY: "postgresql://fd_query:x@h/x?sslmode=require" };
    const c = parseConfig({ ...ok(), ...ssl, VERCEL_ENV: "production", TURNSTILE_SECRET_KEY: "t", CRON_SECRET: "c".repeat(40),
      SCOPE_SECRET: "s".repeat(40), SESSION_SECRET: "t".repeat(40), AI_MODE: "public", LLM_CHAIN: undefined, NVIDIA_API_KEY: "k", GOOGLE_API_KEY: "" });
    expect(c.AI_MODE).toBe("public");
  });
});
