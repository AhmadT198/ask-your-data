"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ChartSpec } from "@/core/ask/answer";
import { LABEL, type Status } from "@/core/summary/status";
import { CountUp } from "./CountUp";

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
/** Ticket statuses come out of the database as codes; show the names used everywhere else. */
const name = (label: string) => LABEL[label as Status] ?? label;
const EASE = [0.22, 1, 0.36, 1] as const;
type Series = Exclude<ChartSpec, { type: "number" }>;

/** The answer's picture: one number, ranked bars, or a timeline. Drawn here, from rows code picked. */
export function Chart({ spec, fresh = true }: { spec: ChartSpec; fresh?: boolean }) {
  if (spec.type === "number") {
    return (
      <div className="py-2 @container">
        {/* sized by its length, so even a very large number stays on one line */}
        <div className="font-display leading-none font-extrabold tabular whitespace-nowrap" style={{ fontSize: `min(7rem, ${(100 / (0.64 * Math.max(4, fmt(spec.value).length))).toFixed(1)}cqw)` }}><CountUp value={spec.value} format={fmt} fresh={fresh} /></div>
        <div className="mt-2 text-muted first-letter:uppercase">{spec.label}</div>
      </div>
    );
  }
  return spec.type === "bar" ? <Bars spec={spec} fresh={fresh} /> : <Line spec={spec} fresh={fresh} />;
}

function Bars({ spec, fresh }: { spec: Series; fresh: boolean }) {
  const reduce = useReducedMotion() || !fresh;
  const points = spec.points.slice(0, 12);
  const max = Math.max(...points.map((p) => p.value), 0) || 1;
  const top = points[0]?.value;
  // Long names get more room, up to about a third of the card; past that they are cut and the rows have them whole.
  const labels = `clamp(11rem, ${Math.max(...points.map((p) => name(p.label).length)) * 0.58}rem, 17rem)`;
  return (
    <figure>
      <figcaption className="sr-only">{spec.value} by {spec.label}</figcaption>
      <ol className="space-y-2" style={{ "--labels": labels } as React.CSSProperties}>
        {points.map((p, i) => (
          <li key={`${p.label}-${i}`} className="grid grid-cols-[1fr_auto] sm:grid-cols-[var(--labels)_1fr_minmax(2.5rem,auto)] items-center gap-x-3 gap-y-0.5">
            <span className={`truncate max-sm:col-span-2 ${p.value === top ? "font-semibold" : ""}`} title={name(p.label)}>{name(p.label)}</span>
            <span className="h-4 sm:h-6 rounded-[7px] bg-track overflow-hidden">
              <motion.span
                className={`block h-full rounded-[7px] origin-left ${p.value === top ? "bg-highlight" : "bg-bar"}`}
                style={{ width: `${Math.max(2, (p.value / max) * 100)}%` }}
                initial={reduce ? false : { scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.55, delay: Math.min(i * 0.04, 0.3), ease: EASE }}
              />
            </span>
            <span className={`tabular text-right ${p.value === top ? "font-bold" : "font-semibold"}`}>{fmt(p.value)}</span>
          </li>
        ))}
      </ol>
      {spec.points.length > 12 && <p className="mt-3 text-sm text-muted">Top 12 shown; the table has all {spec.points.length}.</p>}
    </figure>
  );
}

function Line({ spec, fresh }: { spec: Series; fresh: boolean }) {
  const reduce = useReducedMotion() || !fresh;
  const n = spec.points.length, few = n <= 6; // few points: each gets its own label; more: only the ends, and the rows have the rest
  const W = 800, H = 230, P = 14, side = few ? W / n / 2 : P;
  const vals = spec.points.map((p) => p.value);
  const max = Math.max(...vals), min = Math.min(0, ...vals);
  const x = (i: number) => side + (i * (W - 2 * side)) / Math.max(1, n - 1);
  const y = (v: number) => H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
  const d = spec.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const shown = few ? spec.points : [spec.points[0]!, spec.points.at(-1)!];
  return (
    <figure>
      <figcaption className="sr-only">{spec.value} over {spec.label}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={spec.points.map((p) => `${p.label}: ${fmt(p.value)}`).join(", ")}>
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--line)" strokeWidth={2} />
        <motion.path d={d} fill="none" stroke="var(--highlight)" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round"
          initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, ease: EASE }} />
        {spec.points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r={few ? 9 : 6} fill="var(--highlight)" stroke="var(--surface)" strokeWidth={3}><title>{`${p.label}: ${fmt(p.value)}`}</title></circle>)}
      </svg>
      <div className={few ? "grid mt-2 text-center" : "flex justify-between mt-2"} style={few ? { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` } : undefined} aria-hidden>
        {shown.map((p, i) => <span key={i} className="min-w-0"><span className="block font-bold tabular">{fmt(p.value)}</span><span className="block text-sm text-muted">{p.label}</span></span>)}
      </div>
    </figure>
  );
}
