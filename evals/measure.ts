// Compares models on ten of the questions: right answers, seconds, calls. Prints nothing secret.
import { closePools } from "../src/core/db/pools";
import { model } from "../src/core/llm/models";
import { plan } from "../src/core/ask/plan";
import { BASE_TODAY } from "../db/seed/generate";
import { check } from "./check";
import { QUESTIONS } from "./questions";

const IDS = /^(01|05|07|10|12|13|20|24|26|30)-/;
const keys = { nvidia: process.env.NVIDIA_API_KEY ?? "", google: process.env.GOOGLE_API_KEY ?? "", openrouter: process.env.OPENROUTER_API_KEY ?? "" };
for (const spec of process.argv.slice(2)) {
  let right = 0, infra = 0;
  const secs: number[] = [];
  console.log(`\n## ${spec}`);
  for (const q of QUESTIONS.filter((x) => IDS.test(x.id))) {
    const t = Date.now();
    let line: string;
    try {
      const r = await plan({ llm: model(spec, keys), tenantId: q.tenant, company: q.slot === "a" ? "Northwind Repairs" : "Brightline HVAC", today: BASE_TODAY, question: q.text, timeoutMs: 40_000 });
      const bad = r.kind === "rows" ? check(q.expect, r.result) : r.kind === q.expect.kind ? null : `${r.kind}: ${"why" in r ? r.why : "reason" in r ? r.reason : r.refusal.message}`;
      secs.push((Date.now() - t) / 1000);
      if (!bad) right++;
      line = `${bad ? "WRONG" : "ok   "} ${((Date.now() - t) / 1000).toFixed(1)}s calls=${r.usage.calls} in=${r.usage.input} out=${r.usage.output} ${bad ? bad.slice(0, 160) + (r.kind === "rows" ? " | " + r.sql.replace(/\s+/g, " ").slice(0, 260) : "") : ""}`;
    } catch (e) {
      infra++;
      const x = e as { statusCode?: number; message: string };
      line = `ERROR ${((Date.now() - t) / 1000).toFixed(1)}s ${x.statusCode ?? ""} ${x.message.replace(/\s+/g, " ").slice(0, 130)}`;
    }
    console.log(`${q.id.padEnd(24)} ${line}`);
    await new Promise((r) => setTimeout(r, 4000));
  }
  secs.sort((x, y) => x - y);
  console.log(`== ${spec}: ${right}/10 right, ${infra} service errors, median ${secs[secs.length >> 1]?.toFixed(1)}s, slowest ${secs.at(-1)?.toFixed(1)}s`);
}
await closePools();
