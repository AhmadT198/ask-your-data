"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ChartSpec } from "@/core/ask/answer";
import { CountUp } from "./CountUp";

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const EASE = [0.22, 1, 0.36, 1] as const;
type Series = Exclude<ChartSpec, { type: "number" }>;

/** The answer's picture: one number, ranked bars, or a timeline. Drawn here, from rows code picked. */
export function Chart({ spec }: { spec: ChartSpec }) {
  if (spec.type === "number") {
    return (
      <div className="py-2">
        <div className="text-[2.75rem] leading-none font-semibold tracking-tight tabular"><CountUp value={spec.value} format={fmt} /></div>
        <div className="mt-1.5 text-sm text-muted first-letter:uppercase">{spec.label}</div>
      </div>
    );
  }
  return spec.type === "bar" ? <Bars spec={spec} /> : <Line spec={spec} />;
}

function Bars({ spec }: { spec: Series }) {
  const reduce = useReducedMotion();
  const points = spec.points.slice(0, 12);
  const max = Math.max(...points.map((p) => p.value), 0) || 1;
  const top = points[0]?.value;
  return (
    <figure>
      <figcaption className="sr-only">{spec.value} by {spec.label}</figcaption>
      <ol className="space-y-1.5">
        {points.map((p, i) => (
          <li key={`${p.label}-${i}`} className="grid grid-cols-[minmax(6rem,38%)_1fr_auto] items-center gap-3 text-sm">
            <span className="truncate text-muted" title={p.label}>{p.label}</span>
            <span className="h-5 rounded-[4px] bg-surface-2 overflow-hidden">
              <motion.span
                className={`block h-full rounded-[4px] origin-left ${p.value === top ? "bg-accent" : "bg-[color-mix(in_srgb,var(--accent)_32%,var(--surface-2))]"}`}
                style={{ width: `${Math.max(2, (p.value / max) * 100)}%` }}
                initial={reduce ? false : { scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.55, delay: Math.min(i * 0.04, 0.3), ease: EASE }}
              />
            </span>
            <span className={`tabular w-14 text-right ${p.value === top ? "font-semibold text-text" : "text-muted"}`}>{fmt(p.value)}</span>
          </li>
        ))}
      </ol>
      {spec.points.length > 12 && <p className="mt-2 text-xs text-faint">Top 12 shown; the table has all {spec.points.length}.</p>}
    </figure>
  );
}

function Line({ spec }: { spec: Series }) {
  const reduce = useReducedMotion();
  const W = 400, H = 150, P = 8;
  const vals = spec.points.map((p) => p.value);
  const max = Math.max(...vals), min = Math.min(0, ...vals);
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, spec.points.length - 1);
  const y = (v: number) => H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
  const d = spec.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  return (
    <figure>
      <figcaption className="sr-only">{spec.value} over {spec.label}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={spec.points.map((p) => `${p.label}: ${fmt(p.value)}`).join(", ")}>
        <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="var(--line)" />
        <motion.path d={d} fill="none" stroke="var(--accent)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round"
          initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, ease: EASE }} />
        {spec.points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r={3} fill="var(--surface)" stroke="var(--accent)" strokeWidth={2} />)}
      </svg>
      <div className="flex justify-between text-xs text-faint tabular mt-1">
        <span>{spec.points[0]?.label}</span><span>{spec.points.at(-1)?.label}</span>
      </div>
    </figure>
  );
}
