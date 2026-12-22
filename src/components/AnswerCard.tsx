"use client";

import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Clock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { chartHidesNumbers } from "@/core/ask/answer";
import type { AskOutcome } from "@/core/ask/ask";
import { Chip } from "./Badges";
import { Chart } from "./Chart";

const fmt = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v === null ? "—" : String(v));

/** `at`: when the answer arrived. Only a new answer animates in; one from earlier in the visit is simply there. */
export function AnswerCard({ outcome, at, company }: { outcome: AskOutcome; at: number; company: string }) {
  const [fresh] = useState(() => Date.now() - at < 1500);
  return (
    <motion.article
      initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="glass rounded-card px-5 py-5 sm:px-7 sm:pt-6"
    >
      {body(outcome, company, at, fresh)}
    </motion.article>
  );
}

function body(o: AskOutcome, company: string, at: number, fresh: boolean) {
  if (o.kind === "answer") return <Answer o={o} fresh={fresh} />;
  if (o.kind === "protected") {
    return (
      <div className="flex gap-3 items-start" role="status">
        <ShieldCheck className="text-shield shrink-0 mt-0.5" size={24} aria-hidden />
        <div>
          <p className="font-display text-lg font-bold text-shield">Protected</p>
          <p className="mt-0.5">{o.message}</p>
          <p className="text-sm text-muted mt-1.5">This attempt is in the audit log. Nothing outside {company} was read.</p>
        </div>
      </div>
    );
  }
  if (o.kind === "limited") return <Limited message={o.message} readyAt={at + (o.retryAfterS ?? 60) * 1000} />;
  return <p>{o.message}</p>;
}

function Answer({ o, fresh }: { o: Extract<AskOutcome, { kind: "answer" }>; fresh: boolean }) {
  const [showSql, setShowSql] = useState(false);
  const [showTable, setShowTable] = useState(!o.chart || chartHidesNumbers(o.table)); // the rows are the answer, or part of it
  return (
    <div>
      <h2 className="font-display text-xl sm:text-[1.625rem] font-bold leading-tight max-w-[34ch] [overflow-wrap:anywhere]">{o.sentence}</h2>
      {o.chart && <div className="mt-5"><Chart spec={o.chart} fresh={fresh} /></div>}
      <div className="flex flex-wrap gap-1.5 mt-5">
        <Chip>Read-only</Chip>
        <Chip tone={o.source === "recorded" ? "warn" : "neutral"}>{o.source === "recorded" ? "Recorded answer, live query" : "Live answer"}</Chip>
        {o.from && <Chip>From: {o.from}</Chip>}
      </div>
      <div className="mt-2 flex flex-wrap gap-1 -ml-3">
        <button className="btn btn-quiet !px-3" aria-expanded={showSql} onClick={() => setShowSql((v) => !v)}>
          <ChevronDown size={15} className={`transition-transform ${showSql ? "rotate-180" : ""}`} aria-hidden />{showSql ? "Hide query" : "Show query"}
        </button>
        {o.table.rows.length > 0 && (
          <button className="btn btn-quiet !px-3" aria-expanded={showTable} onClick={() => setShowTable((v) => !v)}>
            <ChevronDown size={15} className={`transition-transform ${showTable ? "rotate-180" : ""}`} aria-hidden />{showTable ? "Hide rows" : `Show ${o.table.rows.length} row${o.table.rows.length === 1 ? "" : "s"}`}
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {showSql && (
          <motion.div key="sql" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <pre className="mt-2 rounded-panel bg-inset p-4 overflow-x-auto whitespace-pre">{o.sql}</pre>
            <p className="mt-2 text-sm text-muted">
              Ran as a read-only database login, limited to this company by row-level security, in {o.table.ms} ms.{o.source === "live" ? ` Model: ${o.model.split(":").pop()}.` : ""}
            </p>
          </motion.div>
        )}
        {showTable && (
          <motion.div key="rows" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="mt-2 overflow-x-auto">
            <table className="w-full text-[0.9375rem] tabular">
              <thead><tr className="text-left text-faint">{o.table.columns.map((c, i) => <th key={i} className="font-medium py-1.5 pr-4 whitespace-nowrap">{c.replace(/_/g, " ")}</th>)}</tr></thead>
              <tbody>{o.table.rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((v, j) => <td key={j} className="py-1.5 pr-4">{fmt(v)}</td>)}</tr>)}</tbody>
            </table>
            {o.table.truncated && <p className="mt-1 text-xs text-faint">More rows exist than are shown here.</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Limited({ message, readyAt }: { message: string; readyAt: number }) {
  const wait = () => Math.max(0, Math.ceil((readyAt - Date.now()) / 1000));
  const [left, setLeft] = useState(wait);
  useEffect(() => {
    const t = setInterval(() => setLeft(wait()), 1000);
    return () => clearInterval(t);
  }, [readyAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex gap-3 items-start" role="status">
      <Clock className="text-warn shrink-0 mt-0.5" size={22} aria-hidden />
      <div>
        <p>{message}</p>
        <p className="text-sm text-muted mt-1 tabular">{left > 0 ? `Ready again in ${left} s.` : "You can ask again now."} This was logged.</p>
      </div>
    </div>
  );
}
