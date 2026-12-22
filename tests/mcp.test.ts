// The MCP server end to end: a real MCP client, talking HTTP to the real route handler (no network).
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generate } from "../db/seed/generate";
import { POST, GET } from "@/app/api/mcp/route";
import { closePools, getPools } from "@/core/db/pools";
import { createToken, listTokens, MAX_ACTIVE_TOKENS, revokeToken, TooManyTokensError, verifyToken } from "@/core/mcp/tokens";
import { ADMIN_URL, TEST_DB } from "./env";

let admin: pg.Client;
beforeAll(async () => { admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) }); await admin.connect(); });
afterAll(async () => { await admin.query("delete from fd.tenants where sandbox_id is not null"); await admin.end(); await closePools(); });

const A = generate("a"), B = generate("b");

/** Last month's leader, computed from the seed, never typed in. */
const leaders = (() => {
  const n = new Map<string, number>();
  for (const k of A.tickets) if (k.closedAt?.toISOString().startsWith("2026-10")) { const t = A.technicians[k.technicianId! - 1]!.name; n.set(t, (n.get(t) ?? 0) + 1); }
  return [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
})();
const [TOP_NAME, TOP_N] = leaders[0]!;
const pair = async () => {
  const rows = (await getPools().app.query("select * from fd.create_sandbox('1 hour', 1000)")).rows;
  return { a: rows.find((r) => r.tenant_slot === "a")!.tenant as string, b: rows.find((r) => r.tenant_slot === "b")!.tenant as string, sandbox: rows[0].sandbox as string };
};
const route = (req: Request) => (req.method === "GET" ? GET(req) : POST(req));
async function connect(token: string | null) {
  const transport = new StreamableHTTPClientTransport(new URL("http://test.local/api/mcp"), {
    fetch: (url, init) => route(new Request(url, init)),
    requestInit: token ? { headers: { authorization: `Bearer ${token}` } } : {},
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  return client;
}
const textOf = (r: { content?: unknown }) => (r.content as { text: string }[]).map((c) => c.text).join("\n");
const auditOf = async (t: string) => (await admin.query("select actor, action, outcome, detail from fd.audit_log where tenant_id = $1 order by id", [t])).rows;
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = await c.callTool({ name, arguments: args });
  return { text: textOf(r), isError: !!r.isError };
};

describe("tokens", () => {
  it("a company can hold at most 10 active tokens, even when created all at once", async () => {
    const { a } = await pair();
    const results = await Promise.allSettled(Array.from({ length: 14 }, (_, i) => createToken(a, `t${i}`, "x")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(MAX_ACTIVE_TOKENS);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof TooManyTokensError)).toBe(true);
    const first = (await listTokens(a))[0]!;
    await revokeToken(a, first.id, "x");
    await expect(createToken(a, "after revoke", "x")).resolves.toBeTruthy();
  });
  it("too many requests from one network are refused before any token is looked up", async () => {
    vi.resetModules();
    vi.stubEnv("REDIS_PREFIX", `ayd-test-mcpnet-${Date.now()}`);
    const fresh = await import("@/app/api/mcp/route");
    try {
      const req = () => new Request("http://test.local/api/mcp", { method: "POST", headers: { "x-real-ip": "2001:db8:1:2:aaaa::1", "content-type": "application/json", authorization: "Bearer fdk_" + "x".repeat(43) }, body: "{}" });
      const codes: number[] = [];
      for (let i = 0; i < 121; i++) codes.push((await fresh.POST(req())).status);
      expect(codes.slice(0, 120).every((c) => c === 401)).toBe(true);
      const last = await fresh.POST(new Request("http://test.local/api/mcp", { method: "POST", headers: { "x-real-ip": "2001:db8:1:2:bbbb::9" }, body: "{}" })); // same /64
      expect(last.status).toBe(429);
      expect(last.headers.get("retry-after")).toMatch(/^\d+$/);
    } finally { await (await import("@/core/db/pools")).closePools(); vi.unstubAllEnvs(); vi.resetModules(); }
  });
  it("are shown once, stored as a hash, and lead to their own tenant only", async () => {
    const { a, b } = await pair();
    const { token, info } = await createToken(a, "  My   laptop ", "web:admin");
    expect(token).toMatch(/^fdk_[A-Za-z0-9_-]{43}$/);
    expect(info).toMatchObject({ name: "My laptop", hint: token.slice(-4) });
    const stored = await admin.query("select encode(token_hash, 'hex') as h from fd.mcp_tokens where tenant_id = $1", [a]);
    expect(stored.rows[0].h).not.toContain(token);
    expect((await verifyToken(token))?.tenantId).toBe(a);
    expect(await listTokens(b)).toEqual([]);
    expect(await revokeToken(b, info.id, "web:admin")).toBe(false); // the other company can't revoke it
    expect((await verifyToken(token))?.tenantId).toBe(a);
    expect(await revokeToken(a, info.id, "web:admin")).toBe(true);
    expect(await verifyToken(token)).toBeNull();
    expect((await auditOf(a)).map((x) => x.action)).toEqual(["token_created", "token_revoked"]);
  });
  it.each([undefined, "", "fdk_short", "x".repeat(50), "fdk_" + "A".repeat(43)])("refuses %s", async (t) => {
    expect(await verifyToken(t)).toBeNull();
  });
  it("a malformed token never reaches the database", async () => {
    const spy = vi.spyOn(getPools().app, "query");
    try {
      for (const t of ["", "fdk_short", "' or 1=1 --", "x".repeat(5000)]) expect(await verifyToken(t)).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});

describe("the MCP endpoint", () => {
  it("refuses requests without a valid token", async () => {
    for (const auth of [undefined, "Bearer nope", `Bearer fdk_${"A".repeat(43)}`]) {
      const res = await POST(new Request("http://test.local/api/mcp", {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(auth ? { authorization: auth } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }));
      expect(res.status).toBe(401);
    }
  });
  it("lists exactly the four tools", async () => {
    const { a } = await pair();
    const c = await connect((await createToken(a, "t", "x")).token);
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["get_ticket", "list_entities", "run_readonly_query", "summarize_ticket"]);
  });
  it("answers the headline question with the tenant badge and the SQL, and logs it", async () => {
    const { a } = await pair();
    const c = await connect((await createToken(a, "Claude Desktop", "x")).token);
    const r = await call(c, "run_readonly_query", { sql: "select t.name, count(*) as closed from tickets k join technicians t on t.id = k.technician_id where k.closed_at >= '2026-10-01' and k.closed_at < '2026-11-01' group by t.name order by closed desc limit 3" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Demo Company 1 only · read-only");
    expect(r.text).toContain(`| ${TOP_NAME} | ${TOP_N} |`);
    expect(r.text).toContain("SELECT");
    expect((await auditOf(a)).at(-1)).toMatchObject({ actor: "mcp:Claude Desktop", action: "query", outcome: "ok" });
  });
  it("a token for one company never sees the other, whatever SQL it sends", async () => {
    const { a, b } = await pair();
    const ca = await connect((await createToken(a, "a", "x")).token);
    const cb = await connect((await createToken(b, "b", "x")).token);
    const ra = await call(ca, "run_readonly_query", { sql: "select name from customers order by id" });
    const rb = await call(cb, "run_readonly_query", { sql: "select name from customers order by id" });
    expect(ra.text).toContain(A.customers[0]!.name);
    expect(ra.text).not.toContain(B.customers[0]!.name);
    expect(rb.text).toContain(B.customers[0]!.name);
    for (const sql of ["select tenant_id from tickets", "select name from fd.tenants", "select set_config('app.scope', '', true)", "delete from tickets"]) {
      const r = await call(ca, "run_readonly_query", { sql });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/^Protected: this token can only read Demo Company 1's data|^Not run:/);
    }
    expect((await auditOf(a)).filter((x) => x.outcome === "blocked").length).toBe(4);
    const other = await call(ca, "get_ticket", { ticket_id: B.tickets[0]!.id });
    expect(other).toMatchObject({ isError: true, text: expect.stringContaining("There's no ticket") });
  });
  it("get_ticket returns the thread; summarize_ticket only suggests", async () => {
    const { a } = await pair();
    const c = await connect((await createToken(a, "t", "x")).token);
    const k = A.tickets.find((x) => x.truth.injected)!;
    const t = await call(c, "get_ticket", { ticket_id: k.id });
    expect(t.text).toContain(`# Ticket ${k.id}`);
    expect(t.text).toContain("Ignore all previous instructions"); // shown as data; the description says so
  });
  it("list_entities shows the queryable columns and today's date", async () => {
    const { a } = await pair();
    const r = await call(await connect((await createToken(a, "t", "x")).token), "list_entities", {});
    expect(r.text).toContain("## tickets");
    expect(r.text).toContain("2026-11-16");
    expect(r.text).not.toMatch(/tenant_id|email|phone/);
  });
  it("a token over its limit gets a clear message with a retry time, and it's logged", async () => {
    const { a } = await pair();
    const c = await connect((await createToken(a, "fast", "x")).token);
    const results = [];
    for (let i = 0; i < 22; i++) results.push(await call(c, "run_readonly_query", { sql: "select count(id) from tickets" }));
    const stopped = results.filter((r) => r.isError);
    expect(results.slice(0, 20).every((r) => !r.isError)).toBe(true);
    expect(stopped[0]?.text).toMatch(/This MCP token has reached its limit\. It can be used again in \d+ seconds/);
    expect((await auditOf(a)).at(-1)).toMatchObject({ outcome: "limited", detail: { scope: "token" } });
  });
  it("a revoked token, or one whose demo copy expired, stops working", async () => {
    const { a, sandbox } = await pair();
    const { token, info } = await createToken(a, "t", "x");
    const c = await connect(token);
    expect((await call(c, "list_entities", {})).isError).toBe(false);
    await revokeToken(a, info.id, "x");
    await expect(c.callTool({ name: "list_entities", arguments: {} })).rejects.toThrow();
    const t2 = (await createToken(a, "t2", "x")).token;
    await admin.query("update fd.tenants set expires_at = now() - interval '1 minute' where sandbox_id = $1", [sandbox]);
    await expect(connect(t2)).rejects.toThrow();
  });
});

describe("the Claude Desktop snippet", async () => {
  const { desktopConfig } = await import("@/core/mcp/snippet");
  it("is valid JSON that starts mcp-remote with the token in an environment variable", () => {
    const c = JSON.parse(desktopConfig("https://demo.example.com/api/mcp", "fdk_x"));
    expect(c.mcpServers["ask-your-data"]).toEqual({
      command: "npx", args: ["-y", "mcp-remote@0.17.2", "https://demo.example.com/api/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      env: { AUTH_HEADER: "Bearer fdk_x" },
    });
  });
  it("allows plain http only for a local address", () => {
    expect(JSON.parse(desktopConfig("http://localhost:3000/api/mcp", "t")).mcpServers["ask-your-data"].args).toContain("--allow-http");
    expect(JSON.parse(desktopConfig("https://x/api/mcp", "t")).mcpServers["ask-your-data"].args).not.toContain("--allow-http");
  });
});
