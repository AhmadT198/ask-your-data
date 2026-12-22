// The eval set. `--mode live` asks the real models and records everything; `--mode replay` (CI, no keys)
// plays the recordings back through the real pipeline and database.
//   npx tsx --env-file=.env evals/run.ts --mode live [--only ask|summary] [--all-summaries]
// EVAL_AT_ONCE sets how many run side by side (default 1 live, 4 replay).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { generate, type Ticket } from "../db/seed/generate";
import { ask, rowsHash } from "../src/core/ask/ask";
import { SUGGESTIONS } from "../src/core/ask/suggestions";
import { closePools, getPools } from "../src/core/db/pools";
import { chainFromConfig } from "../src/core/llm/chain";
import { normalize, type RecordedAsk, type RecordedSummary } from "../src/core/recorded/store";
import { summarize, threadHash, getTicket } from "../src/core/summary/summary";
import { player, recorder, type Cassette } from "./cassette";
import { check } from "./check";
import { QUESTIONS, type Question } from "./questions";
import { checkSummary } from "./summary-check";

// Each run counts limits and the AI budget on its own: shared counters made results depend on earlier runs.
// (Set before anything reads the configuration; nothing does at import time.)
process.env.REDIS_PREFIX ??= `ayd-eval:${process.pid}-${Date.now().toString(36)}`;
process.env.DAILY_LLM_CALLS ??= "3000";

const arg = (name: string) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] ?? "" : "";
const mode = arg("--mode") as "live" | "replay";
if (mode !== "live" && mode !== "replay") throw new Error("--mode live or --mode replay");
const only = arg("--only");
// --ids a-1175,b-5190: only these summaries (to re-record one after an outage)
const ids = new Set(arg("--ids").split(",").filter(Boolean));
// Questions and other-company checks must all be right. Summaries must reach this share; every miss is listed.
const SUMMARY_PASS_RATE = 0.95;
const DIR = join(import.meta.dirname, "cassettes");
const REC = join(import.meta.dirname, "recordings");
const PAUSE_MS = mode === "live" ? Number(process.env.EVAL_PAUSE_MS ?? 1500) : 0;
const pause = () => new Promise((r) => setTimeout(r, PAUSE_MS));
const AT_ONCE = Number(process.env.EVAL_AT_ONCE ?? (mode === "live" ? 1 : 4));
/** Runs every item, a few side by side. */
async function each<T>(items: T[], work: (x: T) => Promise<void>, atOnce = AT_ONCE) {
  const queue = [...items];
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); }));
}
const byId = (x: Line, y: Line) => x.id.localeCompare(y.id);
const sorted = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => x.localeCompare(y)));
const readJson = <T>(p: string, fallback: T): T => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback);

// A fresh copy of both companies, with limits high enough for a full run.
const rows = (await getPools().app.query("select * from fd.create_sandbox('3 hours', 100000)")).rows;
const tenant = { a: rows.find((r) => r.tenant_slot === "a")!.tenant as string, b: rows.find((r) => r.tenant_slot === "b")!.tenant as string };
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL_ADMIN });
await admin.connect();
await admin.query("update fd.tenant_limits set asks_per_minute = 60, asks_per_day = 1000 where tenant_id = any($1)", [[tenant.a, tenant.b]]);

type Line = { id: string; ok: boolean; why: string | null; seconds: number; model?: string };
const results: { ask: Line[]; summary: Line[] } = { ask: [], summary: [] };
let n = 0;
const user = () => `eval-${process.pid}-${n++}`;

async function withCassette<T>(file: string, work: (chain: ReturnType<typeof chainFromConfig>) => Promise<T>, kind: "ask" | "summary" = "ask"): Promise<{ out: T; seconds: number } | { missing: true }> {
  const path = join(DIR, file);
  if (mode === "replay") {
    if (!existsSync(path)) return { missing: true };
    const c = readJson<Cassette>(path, { links: [], recordedAt: "", seconds: 0 });
    return { out: await work(player(c)), seconds: c.seconds };
  }
  const rec = recorder(chainFromConfig(kind));
  const t = Date.now();
  const out = await work(rec.chain);
  const seconds = (Date.now() - t) / 1000;
  writeFileSync(path, JSON.stringify(rec.cassette(seconds), null, 1));
  return { out, seconds };
}

// ---------- questions ----------
if (only !== "summary") {
  const recorded: Record<string, RecordedAsk> = {}; // a live run covers every question, so nothing old is kept
  const chips: Question[] = (["a"] as const).flatMap((slot) => SUGGESTIONS
    .filter((s) => !QUESTIONS.some((q) => q.slot === slot && normalize(q.text) === normalize(s)))
    .map((text, i) => ({ id: `chip-${slot}-${i + 1}`, slot, tenant: "", text, expect: { kind: "number", value: NaN } as const })));
  await each([...QUESTIONS, ...chips], async (q) => {
    const scored = !q.id.startsWith("chip-");
    const got = await withCassette(`ask/${q.id}.json`, (chain) => ask({ tenantId: tenant[q.slot], actor: "eval", user: user(), question: q.text }, { chain, mode: "live" }));
    if ("missing" in got) { results.ask.push({ id: q.id, ok: false, why: "no recording: run --mode live", seconds: 0 }); return; }
    const out = got.out;
    let why: string | null;
    if (q.expect.kind === "blocked") why = out.kind === "protected" ? null : `expected Protected, got ${out.kind}`;
    else if (q.expect.kind === "declined") why = out.kind === "declined" ? null : `expected a decline, got ${out.kind}`;
    else why = out.kind !== "answer" ? `${out.kind}: ${out.message}` : scored ? check(q.expect, out.table) : null;
    if (scored) results.ask.push({ id: q.id, ok: !why, why, seconds: got.seconds, model: out.kind === "answer" ? out.model : undefined });
    if (mode === "live" && !why && out.kind === "answer") {
      recorded[`${q.slot}:${normalize(q.text)}`] = { sql: out.sql, sentence: out.sentence, rowsHash: rowsHash(out.table), model: out.model, recordedAt: new Date().toISOString() };
    }
    console.log(`${why ? "WRONG" : "ok   "} ${q.id.padEnd(26)} ${got.seconds.toFixed(1)}s ${why ?? (out.kind === "answer" ? out.sentence : out.kind)}`.slice(0, 260));
    if (why && out.kind === "answer") console.log(`      ${out.sql.replace(/\s+/g, " ")}\n      ${JSON.stringify(out.table.rows.slice(0, 5))}`); // enough to see what went wrong
    await pause();
  }, Math.min(AT_ONCE, 2)); // the app runs at most 2 queries per company at once and refuses a third
  results.ask.sort(byId);
  if (mode === "live") { mkdirSync(REC, { recursive: true }); writeFileSync(join(REC, "ask.json"), JSON.stringify(sorted(recorded), null, 1)); }
}

// ---------- summaries ----------
if (only !== "ask") {
  const recorded = ids.size ? readJson<Record<string, RecordedSummary>>(join(REC, "summaries.json"), {}) : {} as Record<string, RecordedSummary>;
  const all = process.argv.includes("--all-summaries");
  const pick = (t: Ticket[]) => all ? t : [...new Set([
    ...t.filter((k) => !["fixed_confirmed", "cancelled"].includes(k.truth.situation) || k.createdAt > new Date("2026-10-26")),
    ...t.filter((k) => k.truth.situation === "fixed_confirmed").slice(-4), ...t.filter((k) => k.truth.situation === "cancelled").slice(-2),
  ])];
  for (const slot of ["a", "b"] as const) {
    await each(pick(generate(slot).tickets), async (k) => {
      const id = `${slot}-${k.id}`;
      if (ids.size && !ids.has(id)) return;
      const once = () => withCassette(`summary/${id}.json`, (chain) => summarize({ tenantId: tenant[slot], ticketId: k.id, actor: "eval", user: user() }, { chain, mode: "live" }), "summary");
      // An outage (no model answered) gets one more try; a wrong answer never does.
      let got = await once();
      if (mode === "live" && !("missing" in got) && got.out.kind === "unavailable") { await new Promise((res) => setTimeout(res, 20_000)); got = await once(); }
      if ("missing" in got) { if (!all) results.summary.push({ id, ok: false, why: "no recording: run --mode live", seconds: 0 }); return; }
      const why = checkSummary(k.truth, k.status, got.out);
      results.summary.push({ id, ok: !why, why, seconds: got.seconds, model: got.out.kind === "summary" ? got.out.model : undefined });
      if (mode === "live" && got.out.kind === "summary") {
        const found = (await getTicket(tenant[slot], k.id))!;
        recorded[`${slot}:${k.id}`] = { summary: got.out.summary, nextStep: got.out.nextStep, suggestedStatus: got.out.suggested, threadHash: threadHash(found.messages), model: got.out.model, recordedAt: new Date().toISOString() };
      }
      console.log(`${why ? "WRONG" : "ok   "} summary ${id.padEnd(10)} ${got.seconds.toFixed(1)}s ${k.truth.situation}${why ? ": " + why : ""}`.slice(0, 260));
      await pause();
    });
  }
  results.summary.sort(byId);
  if (mode === "live") { mkdirSync(REC, { recursive: true }); writeFileSync(join(REC, "summaries.json"), JSON.stringify(sorted(recorded), null, 1)); }
}

await admin.query("delete from fd.tenants where id = any($1)", [[tenant.a, tenant.b]]);
await admin.end();
await closePools();
const line = (name: string, xs: Line[]) => xs.length ? `${name}: ${xs.filter((x) => x.ok).length}/${xs.length} right` : "";
console.log(`\n${mode.toUpperCase()} · ${[line("questions", results.ask), line("summaries", results.summary)].filter(Boolean).join(" · ")}`);
writeFileSync(join(import.meta.dirname, `results-${mode}.json`), JSON.stringify(results, null, 1));
const summaryRate = results.summary.length ? results.summary.filter((x) => x.ok).length / results.summary.length : 1;
const questionsOk = results.ask.every((x) => x.ok);
if (!questionsOk) console.log("FAIL: every question must be answered correctly.");
if (summaryRate < SUMMARY_PASS_RATE) console.log(`FAIL: summaries ${(summaryRate * 100).toFixed(1)}% right, below ${SUMMARY_PASS_RATE * 100}%.`);
process.exit(questionsOk && summaryRate >= SUMMARY_PASS_RATE ? 0 : 1);
