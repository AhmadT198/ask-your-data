// One question, start to finish: limits, the other-company check, the plan (live or recorded), the answer,
// and the audit entry. Everything that decides what a tenant may see happens in code, not in a prompt.
import { generateText, type LanguageModel } from "ai";
import { createHash } from "node:crypto";
import { config, type AiMode } from "../config";
import { asTenant } from "../db/pools";
import { AS_OF } from "../demo";
import { auditNow, type Entry } from "../audit/audit";
import { answerSource } from "../data/sources";
import { checkAsk, CUSTOM_PER_NETWORK, CUSTOM_PER_VISITOR, LimitedError, LimitsDownError, reserveCustom, spendLlmCalls } from "../limits/limits";
import { AiUnavailable, chainFromConfig, ModelFailure, withChain, type Link } from "../llm/chain";
import { normalize, recordedAsk } from "../recorded/store";
import { guard, GuardError } from "../sql/guard";
import { QueryError, runGuarded, type QueryResult } from "../sql/run";
import { company, possessive } from "../tenant";
import { chartFor, extremes, keyNumber, listCheck, numbersCheck, templateSentence, tidySentence, tieCheck, topCheck, type ChartSpec, type KeyNumber } from "./answer";
import { plan, type Usage } from "./plan";
import { SUGGESTIONS } from "./suggestions";

export type AskInput = { tenantId: string; actor: string; user: string; ip?: string; question: string; token?: { id: string; perMinute: number };
  /** Whose custom-question allowance to use in public mode. Without one, only saved answers are given. */
  visitor?: string };
export type AskOutcome =
  | { kind: "answer"; sentence: string; key: KeyNumber | null; chart: ChartSpec | null; table: QueryResult; sql: string; source: "live" | "recorded"; /** Named when a spreadsheet was used. */ from: string | null; model: string; company: string; customLeft?: number }
  | { kind: "protected" | "declined" | "limited" | "unavailable" | "failed" | "used_up"; message: string; customLeft?: number; retryAfterS?: number; company?: string; sql?: string };

export const rowsHash = (r: QueryResult) => createHash("sha256").update(JSON.stringify([r.columns, r.rows])).digest("hex").slice(0, 16);

export async function ask(input: AskInput, deps: { chain?: Link[]; mode?: AiMode } = {}): Promise<AskOutcome> {
  const question = input.question.replace(/\s+/g, " ").trim();
  const me = await company(input.tenantId);
  const log = (e: Omit<Entry, "actor" | "action">) => auditNow(input.tenantId, { actor: input.actor, action: "ask", ...e, detail: { question, ...e.detail } });
  const protectedMsg = `I can only see ${possessive(me.name)} data.`;

  if (!question) return { kind: "failed", message: "Type a question first." };
  if (question.length > 500) return { kind: "failed", message: "Questions can be up to 500 characters." };

  try {
    await checkAsk({ tenantId: input.tenantId, user: input.user, ip: input.ip, perMinute: me.perMinute, perDay: me.perDay, token: input.token });
  } catch (e) {
    if (e instanceof LimitedError) {
      await log({ outcome: "limited", detail: { scope: e.scope, retryAfterS: e.retryAfterS } });
      return { kind: "limited", message: e.message, retryAfterS: e.retryAfterS };
    }
    if (e instanceof LimitsDownError) {
      await log({ outcome: "failed", detail: { reason: "limits unavailable" } });
      return { kind: "unavailable", message: e.message };
    }
    throw e;
  }

  // Asking for another company in the same database is answered the same way whether or not that company exists.
  const namesOther = await asTenant(input.tenantId, async (tx) => (await tx.query("select fd.names_other_tenant($1) as yes", [question])).rows[0].yes as boolean);
  if (namesOther) {
    await log({ outcome: "blocked", detail: { reason: "names another company" } });
    return { kind: "protected", message: protectedMsg, company: me.name };
  }

  const mode = deps.mode ?? config().AI_MODE;
  if (mode === "recorded") return answerRecorded(input, me, question, log);
  if (mode === "public") {
    // A suggested question never goes live, even if its recording is missing.
    const saved = recordedAsk(me.slot, question) || SUGGESTIONS.some((s) => normalize(s) === normalize(question));
    if (saved || !input.visitor) return answerRecorded(input, me, question, log);
    return askCustom(input.visitor, input, me, question, log, deps.chain);
  }
  return answerLive(input, me, question, log, deps.chain);
}

type Me = { name: string; slot: string };
type Log = (e: Omit<Entry, "actor" | "action">) => Promise<void>;

/** One of the visitor's few live questions. It is given back when they got no answer through no fault of theirs. */
async function askCustom(visitor: string, input: AskInput, me: Me, question: string, log: Log, chain?: Link[]): Promise<AskOutcome> {
  let r;
  try {
    r = await reserveCustom(visitor, input.ip);
  } catch (e) {
    if (!(e instanceof LimitsDownError)) throw e;
    await log({ outcome: "failed", detail: { reason: "limits unavailable" } });
    return { kind: "unavailable", message: e.message };
  }
  if (!r.ok) {
    await log({ outcome: "limited", detail: { scope: "custom", why: r.why } });
    return { kind: "used_up", customLeft: 0, message: r.why === "visitor"
      ? `You've used your ${CUSTOM_PER_VISITOR} custom questions. The suggested questions still work.`
      : `Your network has used today's ${CUSTOM_PER_NETWORK} custom questions. The suggested questions still work.` };
  }
  let out: AskOutcome;
  try {
    out = await answerLive(input, me, question, log, chain);
  } catch (e) {
    await r.release();
    throw e;
  }
  const back = out.kind === "failed" || out.kind === "unavailable" || out.kind === "limited";
  return { ...out, customLeft: back ? await r.release() : r.left };
}

async function answerLive(input: AskInput, me: Me, question: string, log: Log, given?: Link[]): Promise<AskOutcome> {
  const protectedMsg = `I can only see ${possessive(me.name)} data.`;
  let usage: Usage = { calls: 0, input: 0, output: 0 };
  try {
    // Each model tried is charged up front for a plan step and the sentence; extra plan steps are charged after.
    const chain = given ?? chainFromConfig();
    const { value: p, model } = await withChain(chain, async (l) => {
      await spendLlmCalls(2);
      return plan({ llm: l.llm, tenantId: input.tenantId, company: me.name, today: AS_OF, question });
    });
    usage = p.usage;
    if (usage.calls > 1) await spendLlmCalls(usage.calls - 1);
    if (p.kind === "refused") {
      const blocked = p.refusal.kind !== "shape";
      await log({ outcome: blocked ? "blocked" : "failed", detail: { reason: p.refusal.message, refusal: p.refusal.kind, model }, inputTokens: usage.input, outputTokens: usage.output });
      return blocked ? { kind: "protected", message: protectedMsg, company: me.name } : { kind: "failed", message: "I couldn't write a query for that. Try asking it another way." };
    }
    if (p.kind === "declined") {
      await log({ outcome: "failed", detail: { declined: p.reason.slice(0, 300), model }, inputTokens: usage.input, outputTokens: usage.output });
      const change = /^\s*(delete|remove|drop|update|change|set|close|cancel|assign|create|add|insert|mark|reopen)\b/i.test(question);
      return { kind: "declined", company: me.name, message: change
        ? "Ask only reads data. It can't change, add or delete anything; ticket changes are made on the ticket page."
        : `I can only answer from ${possessive(me.name)} tickets, customers, technicians and price list, and they don't cover that.` };
    }
    if (p.kind === "failed") {
      await log({ outcome: "failed", detail: { reason: p.why.slice(0, 300), model }, inputTokens: usage.input, outputTokens: usage.output });
      return { kind: "failed", message: "I couldn't get a working query for that. Try asking it another way." };
    }
    const link = chain.find((l) => l.spec === model)!;
    const s = await sentence(link.llm, question, p.result).catch(() => null);
    usage.calls++;
    if (s) { usage.input += s.input; usage.output += s.output; }
    const said = s && tidySentence(s.text);
    const trusted = said && !numbersCheck(said, p.result, question) && !tieCheck(said, p.result) && !topCheck(said, p.result) && !listCheck(said, p.result);
    const checked = trusted ? said : templateSentence(p.result);
    await log({ outcome: "ok", detail: { sql: p.sql, rows: p.result.rows.length, model, ms: p.result.ms, sentenceFromModel: Boolean(trusted) }, inputTokens: usage.input, outputTokens: usage.output });
    return { kind: "answer", sentence: checked, key: keyNumber(p.result), chart: chartFor(p.result), table: p.result, sql: p.sql, source: "live", from: await answerSource(input.tenantId, p.tables), model, company: me.name };
  } catch (e) {
    // No model to ask (all down, or today's budget used up): a suggested question still gets its saved plan,
    // run live on this visitor's copy and labelled as recorded.
    const noModel = e instanceof AiUnavailable || (e instanceof LimitedError && e.scope === "budget");
    if (noModel && recordedAsk(me.slot, question)) {
      await log({ outcome: "failed", detail: { reason: e.message, tried: e instanceof AiUnavailable ? e.tried : undefined, fallback: "saved plan" } });
      return answerRecorded(input, me, question, log);
    }
    if (e instanceof LimitedError) {
      await log({ outcome: "limited", detail: { scope: e.scope } });
      return { kind: "limited", message: e.message, retryAfterS: e.retryAfterS };
    }
    if (e instanceof LimitsDownError || e instanceof AiUnavailable) {
      await log({ outcome: "failed", detail: { reason: e.message, tried: e instanceof AiUnavailable ? e.tried : undefined } });
      return { kind: "unavailable", message: e instanceof AiUnavailable ? "The AI models can't be reached right now. Suggested questions still work from saved answers. Please try again in a few minutes." : e.message };
    }
    throw e;
  }
}

async function answerRecorded(input: AskInput, me: Me, question: string, log: Log): Promise<AskOutcome> {
  const rec = recordedAsk(me.slot, question);
  if (!rec) {
    await log({ outcome: "failed", detail: { reason: "no recorded answer" } });
    return { kind: "unavailable", message: "This demo is answering its suggested questions only right now. Please pick one of those." };
  }
  try {
    const q = await guard(rec.sql); // a recording goes through every check a live answer does
    const result = await runGuarded(input.tenantId, q);
    // The recorded sentence describes the recorded rows. If this visitor changed tickets since, describe the new rows instead.
    const text = rowsHash(result) === rec.rowsHash ? rec.sentence : templateSentence(result);
    await log({ outcome: "ok", detail: { sql: q.sql, rows: result.rows.length, model: `recorded: ${rec.model}`, ms: result.ms } });
    return { kind: "answer", sentence: text, key: keyNumber(result), chart: chartFor(result), table: result, sql: q.sql, source: "recorded", from: await answerSource(input.tenantId, q.tables), model: rec.model, company: me.name };
  } catch (e) {
    if (!(e instanceof GuardError || e instanceof QueryError)) throw e;
    await log({ outcome: "failed", detail: { reason: e.message, sql: rec.sql } });
    return { kind: "failed", message: "This saved answer no longer runs. Please try another question." };
  }
}

const SENTENCE_RULES = `Answer the question in one complete, natural sentence with a verb, the way you would tell the owner of the business. Never reply with only a number or a list.
Examples of the style: "There are 12 open tickets." "Demo Technician 9 closed the most tickets last month, with 31." "Our total revenue last month was $1,250.40."
Use only the numbers and names in the rows. Write money with $ and thousands separators, and round to at most two decimals. Write a month such as 2026-03 as March 2026. Never write null.
When there are more than three rows, a chart beside your sentence already shows them all, so don't go through them: name only the highest, or both when two are level. If the question asks for two things, name the highest of each: "Team Blue has the most jobs, 31, and Team Red has the highest rate, $64."
If the rows are only names, say what they are: "Three customers have no city: …". At most 25 words. No preamble, no markdown.`;

async function sentence(llm: LanguageModel, question: string, r: QueryResult) {
  const out = await generateText({
    model: llm, temperature: 0, maxRetries: 0, abortSignal: AbortSignal.timeout(10_000),
    providerOptions: { nvidia: { reasoningEffort: "none" } }, // thinking first used up the 10 seconds, so the sentence never arrived
    instructions: SENTENCE_RULES,
    prompt: `Question: ${question}\nColumns: ${JSON.stringify(r.columns)}\nRows${r.truncated ? " (first part only)" : ""}: ${JSON.stringify(r.rows.slice(0, 15))}${extremes(r) ? `\n${extremes(r)}` : ""}`,
  });
  const text = out.text.trim().replace(/\s+/g, " ");
  if (!text || text.length > 400) throw new ModelFailure("empty or long sentence");
  return { text, input: out.usage.inputTokens ?? 0, output: out.usage.outputTokens ?? 0 };
}
