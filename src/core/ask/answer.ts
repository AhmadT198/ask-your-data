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

export function chartFor(r: QueryResult): ChartSpec | null {
  const { label, value } = columns(r);
  if (value < 0 || r.rows.length === 0) return null;
  if (r.rows.length === 1) return { type: "number", label: nice(r.columns[value]!), value: r.rows[0]![value] as number };
  if (label < 0 || r.rows.length > 24) return null;
  const points = r.rows.map((row) => ({ label: String(row[label] ?? "(none)"), value: Number(row[value] ?? 0) }));
  const timeline = points.length >= 3 && points.every((p) => MONTHISH.test(p.label));
  return { type: timeline ? "line" : "bar", label: nice(r.columns[label]!), value: nice(r.columns[value]!), points };
}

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
  if (label >= 0 && value >= 0) {
    // The rows can be in any order (by month, lowest first), so the highest is looked up, never assumed to be first.
    const top = Math.max(...r.rows.map((row) => row[value]).filter(isNum));
    const what = nice(r.columns[value]!), best = r.rows.filter((row) => row[value] === top).map((row) => row[label] ?? "(none)");
    if (r.rows.length === 1) return `${best[0]}: ${fmt(top)} ${what}.`;
    if (best.length > 2) return `${best.length} rows are level at ${fmt(top)} ${what}.`;
    if (best.length === 2) return `${best[0]} and ${best[1]} are level at ${fmt(top)} ${what}.`;
    return `Highest ${what}${r.truncated ? " in the rows shown" : ""}: ${best[0]}, with ${fmt(top)}.`;
  }
  if (r.rows.length > 1) return `Here are the ${r.rows.length} rows that answer this.`;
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

/** A tie at the top must be named as one: "1170 has the most" hides that 1179 has as many. */
export function tieCheck(sentence: string, r: QueryResult): string | null {
  const { label, value } = columns(r);
  const [a, b] = r.rows;
  if (label < 0 || value < 0 || !a || !b || a[value] !== b[value]) return null;
  const named = (row: Cell[]) => whole(String(row[label])).test(sentence);
  return named(a) && named(b) ? null : `the top rows are tied, and the sentence doesn't name both`;
}
