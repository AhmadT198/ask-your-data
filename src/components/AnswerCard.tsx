"use client";

import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Clock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { AskOutcome } from "@/core/ask/ask";
import { Chip } from "./Badges";
import { Chart } from "./Chart";

const fmt = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v === null ? "—" : String(v));

export function AnswerCard({ question, outcome, company }: { question: string; outcome: AskOutcome; company: string }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="border-b border-line py-5"
    >
      <p className="text-sm font-medium text-text">{question}</p>
      <div className="mt-3">{body(outcome, company)}</div>
    </motion.article>
  );
}

function body(o: AskOutcome, company: string) {
  if (o.kind === "answer") return <Answer o={o} />;
  if (o.kind === "protected") {
    return (
      <div className="flex gap-3 items-start rounded-panel bg-shield-soft px-4 py-3" role="status">
        <ShieldCheck className="text-shield shrink-0 mt-0.5" size={20} aria-hidden />
        <div>
          <p className="text-sm font-medium text-shield">Protected</p>
          <p className="text-sm text-text mt-0.5">{o.message}</p>
          <p className="text-xs text-muted mt-1">This attempt is in the audit log. Nothing outside {company} was read.</p>
        </div>
      </div>
    );
  }
  if (o.kind === "limited") return <Limited message={o.message} seconds={o.retryAfterS ?? 60} />;
  return <p className="text-sm text-muted">{o.message}</p>;
}

function Answer({ o }: { o: Extract<AskOutcome, { kind: "answer" }> }) {
  const [showSql, setShowSql] = useState(false);
  const [showTable, setShowTable] = useState(false);
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-3">
        <Chip tone="shield"><ShieldCheck size={12} aria-hidden />{o.company} only</Chip>
        <Chip>Read-only</Chip>
        <Chip tone={o.source === "recorded" ? "warn" : "neutral"}>{o.source === "recorded" ? "Recorded answer, live query" : "Live answer"}</Chip>
      </div>
      <p className="text-[0.9375rem] leading-relaxed">{o.sentence}</p>
      {o.chart && <div className="mt-4"><Chart spec={o.chart} /></div>}
      <div className="mt-4 flex flex-wrap gap-1 -ml-3">
        <button className="btn btn-quiet text-sm" aria-expanded={showSql} onClick={() => setShowSql((v) => !v)}>
          <ChevronDown size={15} className={`transition-transform ${showSql ? "rotate-180" : ""}`} aria-hidden />{showSql ? "Hide query" : "Show query"}
        </button>
        {o.table.rows.length > 0 && (
          <button className="btn btn-quiet text-sm" aria-expanded={showTable} onClick={() => setShowTable((v) => !v)}>
            <ChevronDown size={15} className={`transition-transform ${showTable ? "rotate-180" : ""}`} aria-hidden />{showTable ? "Hide rows" : `Show ${o.table.rows.length} row${o.table.rows.length === 1 ? "" : "s"}`}
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {showSql && (
          <motion.div key="sql" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <pre className="mt-2 rounded-panel bg-surface-2 p-3 overflow-x-auto whitespace-pre text-muted">{o.sql}</pre>
            <p className="mt-1.5 text-xs text-faint">
              Ran as a read-only database login, limited to this company by row-level security, in {o.table.ms} ms.{o.source === "live" ? ` Model: ${o.model.split(":").pop()}.` : ""}
            </p>
          </motion.div>
        )}
        {showTable && (
          <motion.div key="rows" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="mt-2 overflow-x-auto">
            <table className="w-full text-sm tabular">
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

function Limited({ message, seconds }: { message: string; seconds: number }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex gap-3 items-start rounded-panel bg-surface-2 px-4 py-3" role="status">
      <Clock className="text-warn shrink-0 mt-0.5" size={18} aria-hidden />
      <div>
        <p className="text-sm">{message}</p>
        <p className="text-xs text-muted mt-1 tabular">{left > 0 ? `Ready again in ${left} s.` : "You can ask again now."} This was logged.</p>
      </div>
    </div>
  );
}
