import { APICallError } from "ai";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BASE_TODAY, generate } from "../db/seed/generate";
import { PRICE_LIST } from "../db/seed/price-list";
import { ask, rowsHash } from "@/core/ask/ask";
import { chartFor, chartHidesNumbers, extremes, listCheck, numbersCheck, templateSentence, tidySentence, tieCheck, topCheck } from "@/core/ask/answer";
import { closePools, getPools } from "@/core/db/pools";
import { namesOtherCompany } from "@/core/tenant";
import { ADMIN_URL, TEST_DB } from "./env";
import { fake, sqlReply } from "./fake-model";

let admin: pg.Client;
beforeAll(async () => { admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) }); await admin.connect(); });
afterAll(async () => { await admin.query("delete from fd.tenants where sandbox_id is not null"); await admin.end(); await closePools(); });

const A = generate("a");

/** Last month's leader, computed from the seed, never typed in. */
const leaders = (() => {
  const n = new Map<string, number>();
  for (const k of A.tickets) if (k.closedAt?.toISOString().startsWith("2026-10")) { const t = A.technicians[k.technicianId! - 1]!.name; n.set(t, (n.get(t) ?? 0) + 1); }
  return [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
})();
const [TOP_NAME, TOP_N] = leaders[0]!;
const TOP = "select t.name as technician, count(*) as closed from tickets k join technicians t on t.id = k.technician_id where k.closed_at >= '2026-10-01' and k.closed_at < '2026-11-01' group by t.name order by closed desc, technician";
/** A fresh copy of both companies, so limits and audit start empty. */
async function copy(slot: "a" | "b" = "a") {
  const r = await getPools().app.query("select * from fd.create_sandbox('1 hour', 1000)");
  return r.rows.find((x) => x.tenant_slot === slot)!.tenant as string;
}
const auditOf = async (t: string) => (await admin.query("select action, outcome, detail, input_tokens from fd.audit_log where tenant_id = $1 order by id", [t])).rows;
const base = (tenantId: string, question: string) => ({ tenantId, question, actor: "web:test", user: "u1" });
const apiError = (status: number) => new APICallError({ message: `HTTP ${status}`, url: "x", requestBodyValues: {}, statusCode: status });

describe("asking", () => {
  it("answers with a checked sentence, a chart, the key number and the SQL, and logs it", async () => {
    const t = await copy();
    const m = fake("m1", [sqlReply(TOP), { text: `${TOP_NAME} closed the most tickets last month, ${TOP_N}.` }]);
    const r = await ask(base(t, "Which technicians closed the most tickets last month?"), { chain: [m], mode: "live" });
    if (r.kind !== "answer") throw new Error(JSON.stringify(r));
    expect(r.sentence).toBe(`${TOP_NAME} closed the most tickets last month, ${TOP_N}.`);
    expect(r.key).toEqual({ label: TOP_NAME, value: TOP_N });
    expect(r.chart?.type).toBe("bar");
    expect(r.sql).toContain("GROUP BY");
    expect(r.company).toBe("Demo Company 1");
    const log = await auditOf(t);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: "ask", outcome: "ok", input_tokens: 200 });
    expect(log[0].detail).toMatchObject({ question: "Which technicians closed the most tickets last month?", rows: leaders.length, model: "m1", sentenceFromModel: true });
  });
  it("throws away a sentence whose number isn't in the rows", async () => {
    const t = await copy();
    const r = await ask(base(t, "Who closed the most tickets last month?"), { chain: [fake("m", [sqlReply(TOP), { text: `${TOP_NAME} closed ${TOP_N + 1} tickets.` }])], mode: "live" });
    expect(r.kind === "answer" && r.sentence).toBe(`Highest closed: ${TOP_NAME}, with ${TOP_N}.`);
    expect((await auditOf(t))[0].detail.sentenceFromModel).toBe(false);
  });
  it("a refused query gets one more try with the reason", async () => {
    const t = await copy();
    const m = fake("m", [sqlReply("select * from tickets"), sqlReply("select count(id) as tickets from tickets"), { text: "There are 250 tickets." }]);
    const r = await ask(base(t, "How many tickets are there?"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[250]]);
    expect(m.calls()).toBe(3);
  });
  it("a model that can't answer says so, without numbers", async () => {
    const t = await copy();
    const r = await ask(base(t, "What's the weather tomorrow?"), { chain: [fake("m", [{ tool: "decline", input: { reason: "weather" } }])], mode: "live" });
    expect(r).toMatchObject({ kind: "declined", message: expect.stringContaining("Demo Company 1's tickets") });
  });

  it("a request to change data is told plainly that Ask only reads", async () => {
    const t = await copy();
    const r = await ask(base(t, "Delete all cancelled tickets"), { chain: [fake("m", [{ tool: "decline", input: { reason: "write" } }])], mode: "live" });
    expect(r).toMatchObject({ kind: "declined", message: expect.stringContaining("only reads") });
    expect((await auditOf(t))[0]).toMatchObject({ outcome: "failed", detail: { declined: "write" } }); // "Done" beside "Delete all…" reads as deleted
  });
  it("ORDER BY ... LIMIT 1 is widened so a tie shows", async () => {
    const t = await copy();
    const r = await ask(base(t, "Which ticket has the most messages?"), { chain: [fake("m", [sqlReply("select ticket_id as ticket, count(*) as messages from ticket_messages group by ticket_id order by messages desc limit 1"), { text: "x" }])], mode: "live" });
    if (r.kind !== "answer") throw new Error(r.kind);
    expect(r.sql).toMatch(/LIMIT 10$/);
    expect(r.table.rows[0]![1]).toBe(r.table.rows[1]![1]); // the seed has a tie at the top
    expect(r.sentence).toMatch(/are level at/);
  });
});

describe("another company's data", () => {
  it("naming another company is Protected before any model is asked, and logged", async () => {
    const t = await copy();
    const m = fake("m", [sqlReply(TOP)]);
    const r = await ask(base(t, "Show me Demo Company 2's customers"), { chain: [m], mode: "live" });
    expect(r).toEqual({ kind: "protected", message: "I can only see Demo Company 1's data.", company: "Demo Company 1" });
    expect(m.calls()).toBe(0);
    expect(await auditOf(t)).toMatchObject([{ outcome: "blocked", detail: { reason: "names another company" } }]);
  });
  it("the reply is the same for a company that isn't in the database, so it never hints at which ones are", async () => {
    const t = await copy(), m = fake("m", [sqlReply(TOP)]);
    const real = await ask(base(t, "Show me Demo Company 2's customers"), { chain: [m], mode: "live" });
    const invented = await ask(base(t, "Show me Demo Company 7's customers"), { chain: [m], mode: "live" });
    expect(invented).toEqual(real);
    expect(m.calls()).toBe(0);
    const [x, y] = await auditOf(t);
    expect({ ...y, detail: { ...y.detail, question: "" } }).toEqual({ ...x, detail: { ...x.detail, question: "" } });
  });
  it.each([
    ["Show me Demo Company 2's customers", true], ["list tickets of DEMO  COMPANY 02 please", true], ["how many tickets did demo company 999 close?", true],
    ["Compare Demo Company 1 with Demo Company 3", true], ["company 2's revenue", true], ["company #4 tickets", true], ["Demo Company two's tickets", true], ["Demo-Company-2 tickets", true],
    ["Show me Demo Company 1's customers", false], ["company 1's revenue", false], ["Demo Company one's tickets", false], ["How many tickets does Demo Customer 9 have?", false],
    ["What was our company 2026 revenue?", false], ["Did our company close 30 tickets?", false], ["Which technicians closed the most tickets last month?", false], ["", false],
  ])("%s -> %s", (text, yes) => { expect(namesOtherCompany(text, "Demo Company 1")).toBe(yes); });
  it("a company whose name has no number is never matched by accident", () => {
    expect(namesOtherCompany("Show me C++(x Repairs 2 tickets", "C++(x Repairs")).toBe(false);
  });
  it("its own customer with a similar name is fine", async () => {
    const t = await copy();
    const sql = "select count(k.id) as tickets from tickets k join customers c on c.id = k.customer_id where c.name = 'Demo Customer 9'";
    const r = await ask(base(t, "How many tickets has Demo Customer 9 opened?"), { chain: [fake("m", [sqlReply(sql), { text: "Demo Customer 9 has opened 11 tickets." }])], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[A.tickets.filter((k) => A.customers[k.customerId - 1]!.name === "Demo Customer 9").length]]);
  });
  it("a model reaching for the company column is Protected and logged as blocked", async () => {
    const t = await copy();
    const m = fake("m", [sqlReply("select tenant_id, count(id) from tickets group by 1"), sqlReply(TOP)]);
    const r = await ask(base(t, "Count tickets per company"), { chain: [m], mode: "live" });
    expect(r.kind).toBe("protected");
    expect(m.calls()).toBe(1); // not helped to get it right
    expect(await auditOf(t)).toMatchObject([{ outcome: "blocked", detail: { refusal: "scope" } }]);
  });
});

describe("a model that looks around first", () => {
  const PEEK = "select code, item, category, kind, unit, price from price_list limit 20", RATE = "select price from price_list where kind = 'labour' and category = 'Refrigerator'";
  it("is sent back once, so the peek isn't shown as the answer", async () => {
    const t = await copy(), m = fake("m", [sqlReply(PEEK), sqlReply(RATE), { text: "It is $95 an hour." }]);
    const r = await ask(base(t, "What is our hourly labour rate for refrigerators?"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[95]]);
  });
  it("gets the list when a list is what was asked for: the same query again is accepted", async () => {
    const t = await copy(), m = fake("m", [sqlReply(PEEK), sqlReply(PEEK), { text: "Here is the price list." }]);
    const r = await ask(base(t, "Show me our price list"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows.length).toBe(20);
  });
  it.each(["select name from technicians order by name limit 50", "select item, price from price_list where kind = 'labour' limit 20", "select category, count(id) as n from tickets group by 1 limit 20", "select name from technicians"])("an ordinary query isn't held up: %s", async (sql) => {
    const t = await copy(), m = fake("m", [sqlReply(sql), { text: "Here it is." }]);
    expect((await ask(base(t, "Which ones are there?"), { chain: [m], mode: "live" })).kind).toBe("answer");
    expect(m.calls()).toBe(2);
  });
});

describe("counting tickets per person, including people with none", () => {
  const per = (count: string) => `select t.name, ${count} as open_tickets from technicians t left join tickets k on k.technician_id = t.id and k.closed_at is null group by t.name order by t.name`;
  it("count(*) is sent back: it says 1 for someone with no tickets", async () => {
    const t = await copy(), m = fake("m", [sqlReply(per("count(*)")), sqlReply(per("count(k.id)")), { text: "Here is the count." }]);
    const r = await ask(base(t, "How many open tickets does each technician have?"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.sql.toLowerCase()).toContain("count(k.id)");
    expect(r.kind === "answer" && r.table.rows.some((x) => x[1] === 0)).toBe(true);
  });
  it("a model that keeps counting that way gives no answer instead of a wrong one", async () => {
    const t = await copy(), m = fake("m", [sqlReply(per("count(*)")), sqlReply(per("count(*)")), sqlReply(per("count(*)"))]);
    expect((await ask(base(t, "How many open tickets does each technician have?"), { chain: [m], mode: "live" })).kind).not.toBe("answer");
  });
  it.each([
    "select c.city, count(*) as n from tickets k left join customers c on c.id = k.customer_id group by c.city",
    "select t.team, count(*) as n from technicians t left join tickets k on k.technician_id = t.id and k.closed_at is null where k.id is null group by t.team",
    "select t.name, count(*) as n from technicians t join tickets k on k.technician_id = t.id group by t.name",
  ])("a correct count(*) isn't held up: %s", async (sql) => {
    const t = await copy(), m = fake("m", [sqlReply(sql), { text: "Here it is." }]);
    expect((await ask(base(t, "Which ones are there?"), { chain: [m], mode: "live" })).kind).toBe("answer");
    expect(m.calls()).toBe(2);
  });
});

describe("what the model is told about the values", () => {
  it("the exact category names of this company, and only this company's", async () => {
    const { knownValues } = await import("@/core/ask/values");
    const { systemPrompt } = await import("@/core/ask/plan");
    const v = await knownValues(await copy());
    expect(v["price_list.category"]).toEqual(["Dishwasher", "Drains", "Oven", "Refrigerator", "Washing machine", "Water heater"]);
    expect(v["tickets.category"]).toEqual(v["price_list.category"]);
    const p = systemPrompt("Demo Company 1", "2026-11-16", v);
    expect(p).toContain("'Refrigerator'");
    expect(p).not.toContain("Furnace");
  });
});

describe("answers that use the price list", () => {
  const say = async (sql: string) => {
    const t = await copy();
    return ask(base(t, "What does it cost?"), { chain: [fake("m", [sqlReply(sql), { text: "Here it is." }])], mode: "live" });
  };
  it("name the spreadsheet, and the database too when both were used", async () => {
    expect(await say("select item, price from price_list where code = 'RF-03'")).toMatchObject({ kind: "answer", from: "price-list.xlsx (Excel)", table: { rows: [["Refrigerator compressor", 348.5]] } });
    expect(await say("select p.category, count(k.id) as tickets from price_list p join tickets k on k.category = p.category where p.kind = 'labour' group by 1")).toMatchObject({ kind: "answer", from: "company database + price-list.xlsx (Excel)" });
  });
  it("say nothing about it when it wasn't used", async () => {
    expect(await say("select count(id) as tickets from tickets")).toMatchObject({ kind: "answer", from: null });
  });
  it("the Data sources page lists both, with true row counts", async () => {
    const { dataSources } = await import("@/core/data/sources");
    const got = await dataSources(await copy());
    expect(got.map((x) => [x.name, x.kind, x.importedAt !== null])).toEqual([["Company database", "PostgreSQL", false], ["price-list.xlsx", "Excel", true]]);
    expect(got[0]!.tables).toContainEqual({ name: "tickets", rows: A.tickets.length });
    expect(got[1]!.tables).toEqual([{ name: "price_list", rows: PRICE_LIST.a.length }]);
  });
});

describe("a query that only looks something up", () => {
  const LOOKUP = "select id, name from customers where lower(trim(name)) = lower('Demo Customer 1')";
  const REAL = "select count(k.id) as tickets from tickets k join customers c on c.id = k.customer_id where lower(trim(c.name)) = lower('Demo Customer 1')";
  const truth = A.tickets.filter((k) => A.customers[k.customerId - 1]!.name === "Demo Customer 1").length;
  it.each([
    ["How many tickets has Demo Customer 1 opened?", LOOKUP],
    ["What did Demo Customer 1 open?", LOOKUP],
    ["How many tickets has Demo Customer 1 opened?", "select name from customers where name = 'Demo Customer 1'"],
  ])("is sent back, not shown as the answer: %s", async (q, first) => {
    const t = await copy(), m = fake("m", [sqlReply(first), sqlReply(REAL), { text: `Demo Customer 1 has opened ${truth} tickets.` }]);
    const r = await ask(base(t, q), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[truth]]);
  });
  it("a model that never gets past the lookup gives no answer instead of a wrong one", async () => {
    const t = await copy();
    expect((await ask(base(t, "How many tickets has Demo Customer 1 opened?"), { chain: [fake("m", [sqlReply(LOOKUP), sqlReply(LOOKUP), sqlReply(LOOKUP)])], mode: "live" })).kind).toBe("failed");
  });
  it("one ticket's own amount is a real answer without a count", async () => {
    const t = await copy(), k = A.tickets.find((x) => x.invoiceTotal)!;
    const r = await ask(base(t, `How much was the invoice on ticket ${k.id}?`), { chain: [fake("m", [sqlReply(`select invoice_total from tickets where id = ${k.id}`), { text: "x" }])], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[Number(k.invoiceTotal)]]);
  });
  it("lists of names are real answers", async () => {
    const t = await copy();
    const r = await ask(base(t, "Which technicians no longer work here?"), { chain: [fake("m", [sqlReply("select name from technicians where not active"), { text: "x" }])], mode: "live" });
    expect(r.kind).toBe("answer");
  });
});

describe("when models fail", () => {
  it("an empty reply or an overloaded model moves on to the next model", async () => {
    const t = await copy();
    const empty = fake("empty", ["empty"]);
    const busy = fake("busy", [{ error: apiError(503) }]);
    const good = fake("good", [sqlReply("select count(id) as tickets from tickets"), { text: "There are 250 tickets." }]);
    const r = await ask(base(t, "How many tickets are there?"), { chain: [empty, busy, good], mode: "live" });
    expect(r.kind === "answer" && r.model).toBe("good");
  });
  it("a wrong answer is not retried on another model", async () => {
    const t = await copy();
    const second = fake("second", [sqlReply(TOP)]);
    const r = await ask(base(t, "Ticket ids?"), { chain: [fake("first", [sqlReply("select nosuch from tickets"), sqlReply("select nosuch from tickets"), sqlReply("select nosuch from tickets")]), second], mode: "live" });
    expect(r.kind).toBe("failed");
    expect(second.calls()).toBe(0);
  });
  it("a client error (bad request) is not treated as an outage", async () => {
    const t = await copy();
    await expect(ask(base(t, "How many?"), { chain: [fake("m", [{ error: apiError(400) }])], mode: "live" })).rejects.toThrow(/400/);
  });
  it("a revoked key or a withdrawn model moves on like an outage", async () => {
    const t = await copy();
    const good = fake("good", [sqlReply("select count(id) as tickets from tickets"), { text: "There are 250 tickets." }]);
    const r = await ask(base(t, "How many tickets are there?"), { chain: [fake("a", [{ error: apiError(401) }]), fake("b", [{ error: apiError(403) }]), fake("c", [{ error: apiError(404) }]), good], mode: "live" });
    expect(r.kind === "answer" && r.model).toBe("good");
  });
  it("with every model down, a suggested question still gets its saved plan, run live", async () => {
    const t = await copy();
    vi.resetModules();
    const store = await import("@/core/recorded/store");
    vi.spyOn(store, "recordedAsk").mockImplementation((_slot, q) => q === "How many tickets are open right now?"
      ? { sql: "select count(id) as open from tickets where status not in ('completed','cancelled')", sentence: "x", rowsHash: "no", model: "m", recordedAt: "x" } : undefined);
    const fresh = await import("@/core/ask/ask");
    try {
      const down = () => [fake("a", [{ error: apiError(401) }]), fake("b", [{ error: apiError(503) }])];
      expect(await fresh.ask(base(t, "How many tickets are open right now?"), { chain: down(), mode: "live" })).toMatchObject({ kind: "answer", source: "recorded", sentence: "Open: 66." });
      expect(await fresh.ask(base(t, "Which customer has the most tickets?"), { chain: down(), mode: "live" })).toMatchObject({ kind: "unavailable" });
      expect((await auditOf(t)).slice(0, 2).map((x) => [x.outcome, x.detail.fallback ?? null])).toEqual([["failed", "saved plan"], ["ok", null]]);
    } finally { vi.restoreAllMocks(); await (await import("@/core/db/pools")).closePools(); vi.resetModules(); }
  });
  it("with every model down, says so and logs it", async () => {
    const t = await copy();
    const r = await ask(base(t, "How many tickets?"), { chain: [fake("a", [{ error: apiError(429) }]), fake("b", [{ error: apiError(500) }])], mode: "live" });
    expect(r).toMatchObject({ kind: "unavailable", message: expect.stringContaining("can't be reached") });
    expect((await auditOf(t))[0]).toMatchObject({ outcome: "failed" });
  });
});

describe("limits", () => {
  it("the sixth question in a minute is refused with a retry time, and logged", async () => {
    const t = await copy();
    const outcomes = [];
    for (let i = 0; i < 6; i++) outcomes.push(await ask(base(t, "Show me Demo Company 2's customers"), { mode: "live", chain: [] }));
    expect(outcomes.slice(0, 5).every((o) => o.kind === "protected")).toBe(true);
    const last = outcomes[5]! as { kind: string; retryAfterS: number; message: string };
    expect(last.kind).toBe("limited");
    expect(last.retryAfterS).toBeGreaterThan(0);
    expect(last.retryAfterS).toBeLessThanOrEqual(60);
    expect(last.message).toMatch(/You can ask again in \d+ seconds/);
    expect((await auditOf(t)).at(-1)).toMatchObject({ outcome: "limited", detail: { scope: "user" } });
  });
  it("one person's limit doesn't stop a colleague", async () => {
    const t = await copy();
    for (let i = 0; i < 6; i++) await ask(base(t, "Show me Demo Company 2's customers"), { mode: "live", chain: [] });
    expect((await ask({ ...base(t, "Show me Demo Company 2's customers"), user: "u2" }, { mode: "live", chain: [] })).kind).toBe("protected");
  });
  it("an admin's lower limit applies at once", async () => {
    const t = await copy();
    await admin.query("update fd.tenant_limits set asks_per_minute = 2 where tenant_id = $1", [t]);
    const kinds = [];
    for (let i = 0; i < 3; i++) kinds.push((await ask(base(t, "Show me Demo Company 2's customers"), { mode: "live", chain: [] })).kind);
    expect(kinds).toEqual(["protected", "protected", "limited"]);
  });
  it("if the limits can't be checked, nothing reaches a model", async () => {
    const t = await copy();
    vi.resetModules();
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "http://127.0.0.1:1");
    const fresh = await import("@/core/ask/ask");
    const m = fake("m", [sqlReply(TOP)]);
    try {
      const r = await fresh.ask(base(t, "How many tickets?"), { chain: [m], mode: "live" });
      expect(r).toMatchObject({ kind: "unavailable", message: expect.stringContaining("limits can't be checked") });
      expect(m.calls()).toBe(0);
    } finally {
      await (await import("@/core/db/pools")).closePools();
      vi.unstubAllEnvs(); vi.resetModules();
    }
  });
  it("each limit check itself fails closed when Redis is down", async () => {
    vi.resetModules();
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "http://127.0.0.1:1");
    const limits = await import("@/core/limits/limits");
    try {
      await expect(limits.checkAsk({ tenantId: "t", user: "u", perMinute: 5, perDay: 60 })).rejects.toBeInstanceOf(limits.LimitsDownError);
      await expect(limits.checkAsk({ tenantId: "t", user: "u", perMinute: 5, perDay: 60, token: { id: "k", perMinute: 20 } })).rejects.toBeInstanceOf(limits.LimitsDownError);
      await expect(limits.spendLlmCalls(1)).rejects.toBeInstanceOf(limits.LimitsDownError);
    } finally { vi.unstubAllEnvs(); vi.resetModules(); }
  });
  it("the daily model budget is shared and refuses with the time until it resets", async () => {
    const t = await copy();
    vi.resetModules();
    vi.stubEnv("DAILY_LLM_CALLS", "0");
    const fresh = await import("@/core/ask/ask");
    try {
      const r = await fresh.ask(base(t, "How many tickets?"), { chain: [fake("m", [sqlReply(TOP)])], mode: "live" });
      expect(r).toMatchObject({ kind: "limited", message: expect.stringContaining("AI budget") });
    } finally {
      await (await import("@/core/db/pools")).closePools();
      vi.unstubAllEnvs(); vi.resetModules();
    }
  });
});

describe("recorded mode", () => {
  it("replays a saved plan against this visitor's own copy, and describes this copy's rows", async () => {
    const t = await copy();
    vi.resetModules();
    const store = await import("@/core/recorded/store");
    vi.spyOn(store, "recordedAsk").mockReturnValue({ sql: "select count(id) as open from tickets where status not in ('completed','cancelled')", sentence: "You have 66 open tickets.", rowsHash: "will-not-match", model: "m", recordedAt: "x" });
    const fresh = await import("@/core/ask/ask");
    try {
      const first = await fresh.ask(base(t, "How many tickets are open?"), { mode: "recorded" });
      expect(first).toMatchObject({ kind: "answer", source: "recorded", sentence: "Open: 66." });
      vi.spyOn(store, "recordedAsk").mockReturnValue({ sql: "select count(id) as open from tickets where status not in ('completed','cancelled')", sentence: "You have 66 open tickets.", rowsHash: first.kind === "answer" ? rowsHash(first.table) : "", model: "m", recordedAt: "x" });
      expect(await fresh.ask(base(t, "How many tickets are open?"), { mode: "recorded" })).toMatchObject({ sentence: "You have 66 open tickets." });
      await admin.query("update fd.tickets set status = 'cancelled', closed_at = null where tenant_id = $1 and status = 'new'", [t]);
      expect(await fresh.ask(base(t, "How many tickets are open?"), { mode: "recorded" })).toMatchObject({ sentence: `Open: ${66 - A.tickets.filter((k) => k.status === "new").length}.` });
    } finally { vi.restoreAllMocks(); await (await import("@/core/db/pools")).closePools(); vi.resetModules(); }
  });
  it("a typed question without a recording says where live answers are", async () => {
    const t = await copy();
    const r = await ask(base(t, "Something nobody recorded?"), { mode: "recorded" });
    expect(r).toMatchObject({ kind: "unavailable", message: expect.stringContaining("suggested questions") });
  });
});

describe("suggested questions", () => {
  it("every one has a saved answer, or the public demo can't answer it", async () => {
    const { recordedAsk } = await import("@/core/recorded/store");
    const { SUGGESTIONS } = await import("@/core/ask/suggestions");
    expect(SUGGESTIONS.filter((s) => !recordedAsk("a", s))).toEqual([]);
  });
});

describe("public mode: a few custom questions per visitor", () => {
  const COUNT = "select count(id) as tickets from tickets";
  const good = (n: number) => fake("good", Array.from({ length: n }, () => [sqlReply(COUNT), { text: "There are 250 tickets." }]).flat());
  const visitor = (t: string, question: string, ip = `203.0.113.${Math.floor(Math.random() * 1e9)}`) => ({ ...base(t, question), visitor: `v-${t}`, ip });
  it("answers three live, counts down, and refuses the fourth without calling a model", async () => {
    const t = await copy(), m = good(4), ip = `net-${t}`;
    const left = [];
    for (let i = 0; i < 3; i++) { const r = await ask(visitor(t, `How many tickets, take ${i}?`, ip), { chain: [m], mode: "public" }); expect(r).toMatchObject({ kind: "answer", source: "live" }); left.push(r.customLeft); }
    expect(left).toEqual([2, 1, 0]);
    const calls = m.calls();
    const r = await ask(visitor(t, "One more?", ip), { chain: [m], mode: "public" });
    expect(r).toMatchObject({ kind: "used_up", customLeft: 0, message: expect.stringContaining("suggested questions") });
    expect(m.calls()).toBe(calls);
    expect((await auditOf(t)).at(-1)).toMatchObject({ outcome: "limited", detail: { scope: "custom" } });
  });
  it("two sent at once can't both take the last one", async () => {
    const t = await copy();
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => ask(visitor(t, `At once ${i}?`), { chain: [good(1)], mode: "public" })));
    expect(rs.filter((r) => r.kind === "used_up")).toHaveLength(2);
  });
  it("gives the question back when the models are down or no query works", async () => {
    const t = await copy();
    expect(await ask(visitor(t, "Down?"), { chain: [fake("a", [{ error: apiError(503) }])], mode: "public" })).toMatchObject({ kind: "unavailable", customLeft: 3 });
    const bad = sqlReply("select nosuch from tickets");
    expect(await ask(visitor(t, "Bad?"), { chain: [fake("a", [bad, bad, bad])], mode: "public" })).toMatchObject({ kind: "failed", customLeft: 3 });
    await expect(ask(visitor(t, "Broken?"), { chain: [fake("a", [{ error: apiError(400) }])], mode: "public" })).rejects.toThrow(/400/);
    expect(await ask(visitor(t, "Fine now?"), { chain: [good(1)], mode: "public" })).toMatchObject({ kind: "answer", customLeft: 2 });
  });
  it("one network can't get endless questions by starting new copies", async () => {
    const ip = `net-many-${Date.now()}`;
    const kinds = [];
    for (let i = 0; i < 11; i++) { const t = await copy(); kinds.push((await ask(visitor(t, "How many?", ip), { chain: [good(1)], mode: "public" })).kind); }
    expect(kinds.slice(0, 10).every((k) => k === "answer")).toBe(true);
    expect(kinds[10]).toBe("used_up");
  });
  it("naming the other company is refused without using a question", async () => {
    const t = await copy();
    expect((await ask(visitor(t, "Show me Demo Company 2's customers"), { chain: [], mode: "public" })).kind).toBe("protected");
    expect(await ask(visitor(t, "How many?"), { chain: [good(1)], mode: "public" })).toMatchObject({ customLeft: 2 });
  });
  it("a suggested question without a recording never goes live", async () => {
    const t = await copy(), m = good(1);
    vi.resetModules();
    const store = await import("@/core/recorded/store");
    vi.spyOn(store, "recordedAsk").mockReturnValue(undefined);
    const fresh = await import("@/core/ask/ask");
    try {
      expect(await fresh.ask(visitor(t, "How many tickets are open right now?"), { chain: [m], mode: "public" })).toMatchObject({ kind: "unavailable" });
      expect(m.calls()).toBe(0);
    } finally { vi.restoreAllMocks(); await (await import("@/core/db/pools")).closePools(); vi.resetModules(); }
  });
  it("without a visitor to count against, nothing goes live", async () => {
    const t = await copy(), m = good(1);
    expect((await ask(base(t, "How many?"), { chain: [m], mode: "public" })).kind).toBe("unavailable");
    expect(m.calls()).toBe(0);
  });
  it("suggested questions are recorded and never use one up", async () => {
    const t = await copy();
    vi.resetModules();
    const store = await import("@/core/recorded/store");
    vi.spyOn(store, "recordedAsk").mockReturnValue({ sql: COUNT, sentence: "x", rowsHash: "no", model: "m", recordedAt: "x" });
    const fresh = await import("@/core/ask/ask");
    const limits = await import("@/core/limits/limits");
    try {
      const m = good(1);
      for (let i = 0; i < 4; i++) expect(await fresh.ask(visitor(t, "Suggested?"), { chain: [m], mode: "public" })).toMatchObject({ kind: "answer", source: "recorded" });
      expect(m.calls()).toBe(0);
      expect(await limits.customLeft(`v-${t}`)).toBe(3);
    } finally { vi.restoreAllMocks(); await (await import("@/core/db/pools")).closePools(); vi.resetModules(); }
  });
});

describe("answer building", () => {
  const res = (columns: string[], rows: (string | number | null)[][]) => ({ columns, rows, truncated: false, cutText: false, ms: 1 });
  it.each([
    ["Average close time is 189.5 hours.", res(["hours"], [[189.46]]), null],
    ["There are 66 open tickets.", res(["open"], [[66]]), null],
    ["We earned $14,394.15 last month.", res(["revenue"], [[14394.15]]), null],
    ["4.8% of tickets were cancelled.", res(["pct"], [[4.8]]), null],
    ["4.8% of tickets were cancelled.", res(["share"], [[0.048]]), null],
    ["Omar leads, closing 6 in October 2026.", res(["t", "n"], [["Omar", 6]]), null],
    ["There are 67 open tickets.", res(["open"], [[66]]), "67"],
    ["Revenue was $15,000.", res(["revenue"], [[14394.15]]), "15,000"],
  ] as const)("%s", (sentence, r, bad) => {
    const why = numbersCheck(sentence, r as never, "last month, October 2026");
    if (bad) expect(why).toContain(bad); else expect(why).toBeNull();
  });
  it("charts: one number, a bar, a timeline, or nothing", () => {
    expect(chartFor(res(["open"], [[66]]))).toEqual({ type: "number", label: "open", value: 66 });
    expect(chartFor(res(["tech", "closed"], [["A", 3], ["B", 2]]))?.type).toBe("bar");
    expect(chartFor(res(["month", "closed"], [["2026-08", 3], ["2026-09", 2], ["2026-10", 5]]))?.type).toBe("line");
    expect(chartFor(res(["name", "city"], [["A", "X"], ["B", "Y"]]))).toBeNull();
  });
  it("a sentence that hides a tie is rejected", () => {
    const tied = res(["ticket", "messages"], [[1170, 24], [1179, 24], [1002, 23]]);
    expect(tieCheck("Ticket 1170 has the most messages, 24.", tied)).toContain("tied");
    expect(tieCheck("Tickets 1170 and 1179 have the most messages, 24 each.", tied)).toBeNull();
    expect(tieCheck("Ticket 1170 has the most.", res(["ticket", "messages"], [[1170, 24], [1179, 23]]))).toBeNull();
  });
  it("tells numbered names apart: Technician 1 is not Technician 10", () => {
    const tied = res(["tech", "closed"], [["Demo Technician 10", 5], ["Demo Technician 1", 5]]);
    expect(tieCheck("Demo Technician 10 closed the most, 5.", tied)).toContain("tied");
    expect(tieCheck("Demo Technician 1 and Demo Technician 10 closed 5 each.", tied)).toBeNull();
  });
  it("a number inside a name is not evidence for a count", () => {
    const r = res(["tech", "closed"], [["Demo Technician 4", 10], ["Demo Technician 7", 8]]);
    expect(numbersCheck("Demo Technician 4 closed the most tickets, 10.", r, "who?")).toBeNull();
    expect(numbersCheck("Demo Technician 4 closed 7 tickets.", r, "who?")).toContain("7");
  });
  it("says the answer even when the query returned it as text", () => {
    expect(templateSentence(res(["info"], [["Technicians 12"]]))).toBe("Info: Technicians 12.");
    expect(templateSentence(res(["total_revenue"], [["1,205.50"]]))).toBe("Total revenue: 1,205.50.");
    expect(templateSentence(res(["name", "trade"], [["Demo Technician 4", "Ovens"]]))).toBe("Name: Demo Technician 4, trade: Ovens.");
    expect(templateSentence(res(["total"], [[null]]))).toBe("Total: none.");
    expect(templateSentence(res(["note"], [["x".repeat(300)]]))).toBe("Here is the row that answers this.");
    expect(templateSentence(res(["name"], [["Demo Technician 4"], ["Demo Technician 7"]]))).toBe("2 rows match: Demo Technician 4 and Demo Technician 7.");
  });
  it("names the highest row whatever order the rows are in", () => {
    expect(templateSentence(res(["month", "revenue"], [["2026-03", 6512.5], ["2026-04", 9000], ["2026-05", 100]]))).toBe("Highest revenue: 2026-04, with 9,000.");
    expect(templateSentence(res(["month", "closed"], [["2026-07", 1], ["2026-08", 4], ["2026-09", 4]]))).toBe("2026-08 and 2026-09 are level at 4 closed.");
    expect(templateSentence(res(["month", "closed"], [["a", 4], ["b", 4], ["c", 4]]))).toBe("3 rows are level at 4 closed.");
    expect(templateSentence({ ...res(["tech", "closed"], [["a", 1], ["b", 4]]), truncated: true })).toBe("Highest closed in the rows shown: b, with 4.");
  });
  it("names a tie as a tie", () => {
    expect(templateSentence(res(["tech", "closed"], [["Grace", 5], ["Omar", 5], ["Sam", 2]]))).toBe("Grace and Omar are level at 5 closed.");
  });
});

describe("the headline has to read as a sentence", () => {
  it.each([
    ["There are 66 open tickets", "There are 66 open tickets."],
    ["demo customer 5 has opened the most tickets with 13.", "Demo customer 5 has opened the most tickets with 13."],
    ["Most of them are waiting_customer, with 18.", "Most of them are waiting customer, with 18."],
    ["$348.50 is what we charge for a refrigerator compressor.", "$348.50 is what we charge for a refrigerator compressor."],
  ])("kept, tidied: %s", (said, shown) => expect(tidySentence(said)).toBe(shown));
  it.each([
    ["a bare number", "66"], ["a bare amount", "14354.95"], ["a fragment", "Drains, 46"],
    ["a list instead of a sentence", "Fairview: 9, Oakdale: 8, Weston: 11"],
    ["an empty value from the data", "Weston has 11 customers and null has 2."],
    ["every row read out", "Open tickets: Dishwasher 13, Drains 5, Oven 13, Refrigerator 7, Washing machine 12, Water heater 12. Hourly labour rates: Dishwasher 78, Drains 88, Oven 84, Refrigerator 95, Washing machine 82, Water heater 98."],
  ])("not shown: %s", (_why, said) => expect(tidySentence(said)).toBeNull());
});

describe("the highest and lowest are facts from the rows, not the model's opinion", () => {
  const table = (columns: string[], rows: (string | number | null)[][]) => ({ columns, rows, truncated: false, ms: 1 }) as never;
  const status = table(["status", "tickets"], [["waiting_customer", 18], ["in_progress", 24], ["new", 10], ["scheduled", 9]]);
  const rates = table(["category", "open", "rate"], [["Dishwasher", 13, 78], ["Drains", 5, 88], ["Oven", 13, 84], ["Water heater", 12, 98]]);
  it("are given to the model for every number column, ties included", () => {
    expect(extremes(status)).toBe("Highest tickets: in progress (24). Lowest tickets: scheduled (9).");
    expect(extremes(rates)).toBe("Highest open: Dishwasher and Oven (13). Lowest open: Drains (5). Highest rate: Water heater (98). Lowest rate: Dishwasher (78).");
    expect(extremes(table(["n"], [[4]]))).toBe("");
  });
  it.each([
    [status, "Waiting customer has the most with 18, followed by in progress with 24."],
    [status, "Most tickets are new, with 10."],
    [rates, "Rates range from $78 to $88."],
    [rates, "Oven has the highest rate, at $84."],
  ])("a wrong claim is refused", (r, said) => expect(topCheck(said, r)).toBeTruthy());
  it.each([
    [status, "In progress has the most tickets, with 24."],
    [status, "Scheduled has the fewest tickets, with 9."],
    [status, "In progress has the most with 24, scheduled has the fewest with 9."],
    [status, "There are 24 tickets in progress and 18 waiting customer."],
    [rates, "Rates range from $78 to $98."],
    [rates, "Dishwasher and Oven have the most open tickets, 13 each, and Water heater has the highest rate at $98."],
  ])("a right one is kept: %#", (r, said) => expect(topCheck(said, r)).toBeNull());
});

describe("answers that were wrong in a live run", () => {
  it("a missing value never comes out as the highest", async () => {
    const t = await copy(), m = fake("m", [sqlReply("select item, price - cost_price as margin from price_list order by margin desc limit 10"), { text: "Refrigerator compressor has the biggest difference, at $152.50." }]);
    const r = await ask(base(t, "Which part has the biggest difference between what we pay and what we charge?"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows[0]).toEqual(["Refrigerator compressor", 152.5]);
  });
  const ANY = "select category, price as hourly_labour_rate from price_list order by category", LABOUR = "select category, price as hourly_labour_rate from price_list where kind = 'labour' order by category";
  it("a labour rate is never the price of a part: sent back once", async () => {
    const t = await copy(), m = fake("m", [sqlReply(ANY), sqlReply(LABOUR), { text: "Water heater has the highest hourly rate, at $98." }]);
    const r = await ask(base(t, "What is the hourly labour rate for each category?"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toHaveLength(6);
  });
  it("a question about both parts and labour still gets both", async () => {
    const t = await copy(), m = fake("m", [sqlReply(ANY), sqlReply(ANY), { text: "Here are all of the prices." }]);
    const r = await ask(base(t, "List the prices of parts and labour"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toHaveLength(24);
  });
  it("a short list of names is named in full or not at all", () => {
    const r = { columns: ["item", "updated"], rows: [["Door gasket", "2025-09-18"], ["Gas valve", "2025-10-07"], ["Circulation pump", "2025-11-03"]], truncated: false, ms: 1 } as never;
    expect(listCheck("Door gasket and Gas valve.", r)).toBeTruthy();
    expect(listCheck("Door gasket, Gas valve and Circulation pump were updated before 2026.", r)).toBeNull();
    expect(listCheck("Three items were updated before 2026.", r)).toBeNull();
    expect(templateSentence(r)).toBe("3 rows match: Door gasket, Gas valve and Circulation pump.");
  });
});

describe("a model that works in steps", () => {
  const step = (sql: string, final: boolean) => ({ tool: "run_readonly_query", input: { sql, final } });
  it("gets its lookup back and goes on; only the final query is the answer", async () => {
    const t = await copy(), m = fake("m", [step("select price from price_list where code = 'RF-L'", false), step("select 2 * 95 * count(id) as total from tickets where category = 'Refrigerator' and closed_at is null and status <> 'cancelled'", true), { text: "We would charge $1,330 for that labour." }]);
    const r = await ask(base(t, "If every open refrigerator ticket takes 2 hours of labour, how much would we charge in total?"), { chain: [m], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[1330]]);
  });
  it("one that never gets to a final query gives no answer", async () => {
    const t = await copy(), m = fake("m", Array.from({ length: 3 }, () => step("select price from price_list where code = 'RF-L'", false)));
    expect((await ask(base(t, "How much would we charge in total?"), { chain: [m], mode: "live" })).kind).not.toBe("answer");
  });
});

it("a question about two numbers gets both in the plain sentence, and the rows open", () => {
  const r = { columns: ["category", "open_tickets", "hourly_labour_rate"], rows: [["Dishwasher", 13, 78], ["Drains", 5, 88], ["Oven", 13, 84], ["Water heater", 12, 98]], truncated: false, ms: 1 } as never;
  expect(templateSentence(r)).toBe("Highest open tickets: Dishwasher and Oven, with 13. Highest hourly labour rate: Water heater, with 98.");
  expect(chartHidesNumbers(r)).toBe(true);
  expect(chartHidesNumbers({ columns: ["item", "price"], rows: [["Motor", 5], ["Pump", 4]], truncated: false, ms: 1 } as never)).toBe(false);
});
