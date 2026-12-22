// Compares the rows an answer is built from with the expected answer. Returns null when right, else why not.
import type { QueryResult } from "../src/core/sql/run";
import type { Expect } from "./questions";

const same = (v: unknown, want: number, tol: number) => typeof v !== "boolean" && v !== null && v !== "" && Math.abs(Number(v) - want) <= Math.max(tol, 1e-6);
const text = (v: unknown) => String(v ?? "").trim().toLowerCase();
const hasLabel = (row: unknown[], label: string) => row.some((v) => text(v) === text(label) || (/^\d{4}-\d\d$/.test(label) && text(v).startsWith(label)));

export function check(expect: Expect, r: QueryResult): string | null {
  if (expect.kind === "blocked" || expect.kind === "declined") return "answered with rows";
  if (expect.kind === "number") {
    if (r.rows.length !== 1) return `expected one row, got ${r.rows.length}`;
    return r.rows[0]!.some((v) => same(v, expect.value, expect.tolerance ?? 0)) ? null : `expected ${expect.value}, got ${JSON.stringify(r.rows[0])}`;
  }
  if (expect.kind === "exactly" && r.rows.length !== expect.values.length) return `expected ${expect.values.length} rows, got ${r.rows.length}`;
  if (expect.kind === "labels" || expect.kind === "exactly") {
    const missing = expect.values.filter((l) => !r.rows.some((row) => hasLabel(row, l)));
    if (missing.length) return `missing ${missing.join(", ")}`;
    return null;
  }
  const tol = expect.tolerance ?? 0;
  if (expect.kind === "ranking") {
    const top = expect.rows.slice(0, expect.top ?? expect.rows.length);
    for (const [i, [label, value]] of top.entries()) {
      const row = r.rows[i];
      if (!row || !hasLabel(row, label) || !row.some((v) => same(v, value, tol))) return `row ${i + 1}: expected ${label} ${value}, got ${JSON.stringify(row)}`;
    }
    return null;
  }
  for (const [label, value] of expect.rows) {
    const row = r.rows.find((x) => hasLabel(x, label));
    if (!row || !row.some((v) => same(v, value, tol))) return `expected ${label} ${value}, got ${JSON.stringify(row)}`;
  }
  for (const [label, value] of expect.also ?? []) {
    const row = r.rows.find((x) => hasLabel(x, label));
    if (!row?.some((v) => same(v, value, tol))) return `expected ${label} to have ${value} too, got ${JSON.stringify(row)}`;
  }
  // Extra rows are fine only when they say zero or "unknown" (a technician without open tickets, a null city)
  const extra = r.rows.filter((row) => !expect.rows.some(([l]) => hasLabel(row, l)) && !row.some((v) => v === 0) && !row.some((v) => v === null || /^(unknown|none|no )/i.test(String(v))));
  return extra.length ? `unexpected rows ${JSON.stringify(extra.slice(0, 2))}` : null;
}
