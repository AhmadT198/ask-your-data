// Turns rows into what people see: a chart, the key number, and one sentence. The chart and key number are
// built by code. The sentence may come from a model, but only if every number in it is in the rows.
import type { Cell, QueryResult } from "../sql/run";

export type ChartSpec =
  | { type: "number"; label: string; value: number }
  | { type: "bar" | "line"; label: string; value: string; points: { label: string; value: number }[] };
export type KeyNumber = { label: string; value: number };

const isNum = (v: Cell | undefined): v is number => typeof v === "number";
const MONTHISH = /^\d{4}-\d\d(-\d\d)?/;

function columns(r: QueryResult) {
  const kinds = r.columns.map((_, i) => {
    const vals = r.rows.map((row) => row[i]).filter((v) => v !== null);
    return vals.length && vals.every((v) => typeof v === "number") ? "num" : "text";
  });
  const text = kinds.indexOf("text");
  if (text >= 0) return { label: text, value: kinds.indexOf("num") };
  // Only numbers, like ticket number and message count: the first one names the row, the next is the value.
  const nums = kinds.flatMap((k, i) => (k === "num" ? [i] : []));
  return nums.length >= 2 && r.rows.length > 1 ? { label: nums[0]!, value: nums[1]! } : { label: -1, value: nums[0] ?? -1 };
}
const nice = (n: string) => n.replace(/_/g, " ");
const words = (v: Cell | undefined) => (typeof v === "string" ? nice(v).trim() : String(v ?? "(none)")); // "in_progress" is for the database

export function chartFor(r: QueryResult): ChartSpec | null {
  const { label, value } = columns(r);
  if (value < 0 || r.rows.length === 0) return null;
  if (r.rows.length === 1) return { type: "number", label: nice(r.columns[value]!), value: r.rows[0]![value] as number };
  if (label < 0 || r.rows.length > 24) return null;
  const points = r.rows.map((row) => ({ label: String(row[label] ?? "(none)"), value: Number(row[value] ?? 0) }));
  const timeline = points.length >= 3 && points.every((p) => MONTHISH.test(p.label));
  return { type: timeline ? "line" : "bar", label: nice(r.columns[label]!), value: nice(r.columns[value]!), points };
}

/** The chart draws one number per row. When the rows hold more, the table has to be open for the answer to be complete. */
export const chartHidesNumbers = (r: QueryResult): boolean =>
  r.rows.length > 1 && columns(r).label >= 0 && r.columns.filter((_, i) => i !== columns(r).label && r.rows.some((row) => isNum(row[i]))).length > 1;

export function keyNumber(r: QueryResult): KeyNumber | null {
  const c = chartFor(r);
  if (!c) return null;
  if (c.type === "number") return { label: c.label, value: c.value };
  return c.type === "bar" ? { label: c.points[0]!.label, value: c.points[0]!.value } : null;
}

export const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

/** A plain sentence built from the rows alone, for when a model's sentence can't be trusted or isn't there. */
export function templateSentence(r: QueryResult): string {
  if (r.rows.length === 0) return "No rows match this question.";
  const { label, value } = columns(r);
  if (r.rows.length === 1 && value >= 0 && (label < 0 || r.columns.length === 1)) {
    return `${nice(r.columns[value]!).replace(/^./, (x) => x.toUpperCase())}: ${fmt(r.rows[0]![value] as number)}.`;
  }
  const several = chartHidesNumbers(r) && !r.truncated ? extremesOf(r).filter((e) => !/(^| )(id|number|year)$/i.test(e.column)) : [];
  if (several.length === 2 && several.every((e) => e.highs.length <= 2)) return several.map((e) => `Highest ${e.column}: ${e.highs.join(" and ")}, with ${fmt(e.high)}.`).join(" ");
  if (label >= 0 && value >= 0) {
    // The rows can be in any order (by month, lowest first), so the highest is looked up, never assumed to be first.
    const top = Math.max(...r.rows.map((row) => row[value]).filter(isNum));
    const what = nice(r.columns[value]!), best = r.rows.filter((row) => row[value] === top).map((row) => words(row[label]));
    if (r.rows.length === 1) return `${best[0]}: ${fmt(top)} ${what}.`;
    if (best.length > 2) return `${best.length} rows are level at ${fmt(top)} ${what}.`;
    if (best.length === 2) return `${best[0]} and ${best[1]} are level at ${fmt(top)} ${what}.`;
    return `Highest ${what}${r.truncated ? " in the rows shown" : ""}: ${best[0]}, with ${fmt(top)}.`;
  }
  if (r.rows.length > 1) {
    const names = label >= 0 && r.rows.length <= 5 ? [...new Set(r.rows.map((row) => words(row[label])))] : [];
    if (names.length === r.rows.length && names.join("").length <= 160) return `${r.rows.length} rows match: ${names.slice(0, -1).join(", ")} and ${names.at(-1)}.`;
    return `Here are the ${r.rows.length} rows that answer this.`;
  }
  // One row of text, such as a count the query wrapped in words: say what it holds.
  const said = r.columns.map((c, i) => `${nice(c)}: ${r.rows[0]![i] ?? "none"}`).join(", ").replace(/^./, (x) => x.toUpperCase());
  return said.length <= 160 ? `${said}.` : "Here is the row that answers this.";
}

/** Finds a name as a whole: "Demo Technician 1" is not in "Demo Technician 10". */
const whole = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");
const NUMERIC_TEXT = /^[\d\s.,:$%TZ+-]+$/; // "2026-10", "1,205": text that is itself a number or a date

/** Every number in the sentence must be one the rows (or the question) show, as written or rounded. */
export function numbersCheck(sentence: string, r: QueryResult, question: string): string | null {
  const known: number[] = []; // not the row count: "closed 7" must not pass because there were 7 rows
  const harvest = (s: string) => { for (const m of s.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) known.push(Number(m[0].replace(/,/g, ""))); };
  const names = new Set<string>();
  for (const v of r.rows.flat()) {
    if (isNum(v)) known.push(v);
    else if (typeof v === "string" && v.trim()) NUMERIC_TEXT.test(v) ? harvest(v) : names.add(v.trim());
  }
  harvest(question);
  // The 4 in "Demo Technician 4" is part of a name. It needs no evidence, and is no evidence for a count of 4.
  const rest = [...names].sort((x, y) => y.length - x.length).reduce((s, n) => s.replace(whole(n), " "), sentence);
  for (const m of rest.matchAll(/-?\$?\d[\d,]*(?:\.\d+)?%?/g)) {
    const text = m[0].replace(/[$,%]/g, "");
    const n = Number(text);
    const decimals = text.includes(".") ? text.split(".")[1]!.length : 0;
    const tol = 0.5 * 10 ** -decimals + 1e-9;
    const ok = known.some((k) => Math.abs(k - n) <= tol || (m[0].endsWith("%") && Math.abs(k * 100 - n) <= tol) || Math.abs(Math.round(k) - n) < 1e-9);
    if (!ok) return `the sentence says ${m[0]}, which isn't in the rows`;
  }
  return null;
}

const LISTING = /(:\s*[^:;,]+[;,]\s*[^:;,]+:)|(:\s*[^,;]+\s\d[\d.]*[,;]\s*[^,;]+\s\d)/; // "Oven: 9, Drains: 8" or "Open: Oven 9, Drains 8"
/** The model's reply as a headline, or null when it isn't one: a bare number, a fragment, or a list read out. */
export function tidySentence(said: string): string | null {
  const s = said.trim().replace(/(\p{L})_(?=\p{L})/gu, "$1 ").replace(/^\p{Ll}/u, (c) => c.toUpperCase()).replace(/([^.!?])$/, "$1.");
  const words = s.split(/\s+/).length;
  return words < 4 || words > 32 || /\b(null|undefined|NaN)\b/.test(s) || LISTING.test(s) ? null : s;
}

type Extreme = { column: string; high: number; low: number; highs: string[]; lows: string[] };
function extremesOf(r: QueryResult): Extreme[] {
  const { label } = columns(r);
  if (label < 0 || r.rows.length < 2) return [];
  return r.columns.flatMap((c, i) => {
    const has = r.rows.filter((row) => isNum(row[i]));
    if (i === label || has.length < 2) return [];
    const vals = has.map((row) => row[i] as number), high = Math.max(...vals), low = Math.min(...vals);
    const named = (v: number) => has.filter((row) => row[i] === v).map((row) => nice(String(row[label] ?? "(none)")).trim());
    return high === low ? [] : [{ column: nice(c), high, low, highs: named(high), lows: named(low) }];
  });
}
/** The highest and lowest of each number column, for the model to use: it gets them wrong when it has to look. */
export function extremes(r: QueryResult): string {
  const say = (names: string[]) => (names.length > 3 ? `${names.length} rows level` : names.join(" and "));
  return extremesOf(r).map((e) => `Highest ${e.column}: ${say(e.highs)} (${e.high}). Lowest ${e.column}: ${say(e.lows)} (${e.low}).`).join(" ");
}

const MOST = /\b(most|highest|largest|biggest|greatest|top|tops|leads?|leading|busiest)\b/i, LEAST = /\b(least|fewest|lowest|smallest|cheapest)\b/i;
/** "Waiting customer has the most, with 18" has only real numbers in it and is still false when another row has 24. */
export function topCheck(sentence: string, r: QueryResult): string | null {
  const all = extremesOf(r);
  if (!all.length || r.truncated) return null;
  const range = /\brang\w+ from \$?([\d,.]*\d)\D+?([\d,.]*\d)/i.exec(sentence);
  if (range) {
    const [a, b] = [range[1]!, range[2]!].map((x) => Number(x.replace(/,/g, ""))) as [number, number];
    if (!all.some((e) => Math.abs(e.low - Math.min(a, b)) < 0.51 && Math.abs(e.high - Math.max(a, b)) < 0.51)) return "the range isn't the lowest and highest";
  }
  const { label } = columns(r), names = r.rows.map((row) => nice(String(row[label] ?? "(none)")).trim());
  // Each part of the sentence that makes a claim must name a row that really is at that end, before any other row.
  for (const part of sentence.split(/[;.]\s|(?:,? (?:and|while|but)|,) (?=[^,;.]*\b(?:has|have|is|are|leads)\b)/i)) {
    for (const [word, side] of [[MOST, "highs"], [LEAST, "lows"]] as const) {
      if (!word.test(part)) continue;
      const first = names.map((n) => ({ n, at: part.search(whole(n)) })).filter((x) => x.at >= 0).sort((x, y) => x.at - y.at || y.n.length - x.n.length)[0];
      if (!first) continue;
      // The number beside the name says which column is meant; without one, any column will do.
      const said = all.filter((e) => numbersIn(part).some((v) => r.rows.some((row) => nice(String(row[label] ?? "")).trim() === first.n && row[r.columns.findIndex((c) => nice(c) === e.column)] === v)));
      if (!(said.length ? said : all).some((e) => e[side].includes(first.n))) return `${first.n} isn't the one with the ${side === "highs" ? "most" : "least"}`;
    }
  }
  return null;
}
const numbersIn = (s: string) => [...s.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, "")));

/** Two names out of three reads as the whole answer. */
export function listCheck(sentence: string, r: QueryResult): string | null {
  const { label, value } = columns(r);
  if (label < 0 || value >= 0 || r.rows.length < 2 || r.rows.length > 5) return null;
  const named = r.rows.filter((row) => whole(nice(String(row[label] ?? "(none)")).trim()).test(sentence)).length;
  return named > 0 && named < r.rows.length ? `it names ${named} of ${r.rows.length}` : null;
}

/** A tie at the top must be named as one: "1170 has the most" hides that 1179 has as many. */
export function tieCheck(sentence: string, r: QueryResult): string | null {
  const { label, value } = columns(r);
  const [a, b] = r.rows;
  if (label < 0 || value < 0 || !a || !b || a[value] !== b[value]) return null;
  const named = (row: Cell[]) => whole(String(row[label])).test(sentence);
  return named(a) && named(b) ? null : `the top rows are tied, and the sentence doesn't name both`;
}
