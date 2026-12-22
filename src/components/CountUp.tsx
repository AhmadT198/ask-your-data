"use client";

import { animate, useMotionValue, useReducedMotion, useTransform, motion } from "motion/react";
import { useEffect } from "react";

export function CountUp({ value, format, fresh = true }: { value: number; format?: (n: number) => string; fresh?: boolean }) {
  const run = !useReducedMotion() && fresh; // otherwise the number is simply there
  const mv = useMotionValue(run ? 0 : value);
  const text = useTransform(mv, (v) => { const n = Number.isInteger(value) ? Math.round(v) : v; return format ? format(n) : String(n); });
  useEffect(() => {
    if (!run) { mv.set(value); return; }
    const c = animate(mv, value, { duration: 0.9, ease: [0.22, 1, 0.36, 1] });
    return () => c.stop();
  }, [mv, value, run]);
  // Screen readers get the final number once, not every step of the count.
  return <><motion.span className="tabular" aria-hidden>{text}</motion.span><span className="sr-only">{format ? format(value) : value}</span></>;
}
