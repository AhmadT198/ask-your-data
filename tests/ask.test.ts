import { APICallError } from "ai";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BASE_TODAY, generate } from "../db/seed/generate";
import { ask, rowsHash } from "@/core/ask/ask";
import { chartFor, numbersCheck, templateSentence, tieCheck } from "@/core/ask/answer";
import { closePools, getPools } from "@/core/db/pools";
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
    expect(r.kind === "answer" && r.sentence).toBe(`${TOP_NAME} comes first with ${TOP_N} closed, out of ${leaders.length} rows.`);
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
  it("its own customer with a similar name is fine", async () => {
    const t = await copy();
    const sql = "select count(k.id) as tickets from tickets k join customers c on c.id = k.customer_id where c.name = 'Lighthouse Cafe'";
    const r = await ask(base(t, "How many tickets has Lighthouse Cafe opened?"), { chain: [fake("m", [sqlReply(sql), { text: "Lighthouse Cafe has opened 11 tickets." }])], mode: "live" });
    expect(r.kind === "answer" && r.table.rows).toEqual([[A.tickets.filter((k) => k.customerId === 9).length]]);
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
    expect(r).toMatchObject({ kind: "unavailable", message: expect.stringContaining("video") });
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
  it("names a tie as a tie", () => {
    expect(templateSentence(res(["tech", "closed"], [["Grace", 5], ["Omar", 5], ["Sam", 2]]))).toBe("Grace and Omar are level at 5 closed.");
  });
});
