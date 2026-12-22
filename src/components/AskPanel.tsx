"use client";

import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AskOutcome } from "@/core/ask/ask";
import { AnswerCard } from "./AnswerCard";

type Item = { id: number; question: string; outcome: AskOutcome | null };

/** The Ask side panel: suggested questions, a box to type in, and the answers, newest first. */
export function AskPanel({ open, onClose, company, suggestions, customLeft }: { open: boolean; onClose: () => void; company: string; suggestions: string[]; customLeft: number | null }) {
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(customLeft); // null: this deployment has no custom-question allowance to show
  const input = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    setTimeout(() => input.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); back?.focus(); };
  }, [open, onClose]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const id = Date.now();
    setItems((xs) => [{ id, question: q, outcome: null }, ...xs]);
    setText("");
    setBusy(true);
    try {
      const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q }) });
      const body = await r.json().catch(() => null);
      const outcome: AskOutcome = body && typeof body.kind === "string" ? body
        : { kind: "failed", message: body?.message ?? "Something went wrong on our side. Please try again." };
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, outcome } : x)));
      if ("customLeft" in outcome && typeof outcome.customLeft === "number") setLeft(outcome.customLeft);
    } catch {
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, outcome: { kind: "failed", message: "The connection dropped before the answer arrived. Please try again." } } : x)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="scrim" className="fixed inset-0 z-40 bg-black/20 sm:bg-black/10" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside
            key="panel" ref={panel} role="dialog" aria-modal="true" aria-label={`Ask about ${company}'s data`}
            initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-y-0 right-0 z-50 w-full sm:w-[460px] bg-bg border-l border-line shadow-[var(--shadow)] flex flex-col"
          >
            <header className="h-14 px-5 flex items-center justify-between border-b border-line shrink-0">
              <h2 className="font-semibold">Ask about your data</h2>
              <button className="btn btn-quiet px-2" onClick={onClose} aria-label="Close the Ask panel"><X size={18} /></button>
            </header>

            <form className="p-5 pb-3 shrink-0" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
              <label htmlFor="ask-input" className="sr-only">Your question</label>
              <div className="relative">
                <textarea
                  id="ask-input" ref={input} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(text); } }}
                  placeholder={`e.g. How many urgent tickets are still open?`}
                  className="field resize-none pr-12"
                />
                <button type="submit" className="btn btn-primary absolute right-2 bottom-2 px-2.5 py-2" disabled={busy || !text.trim()} aria-label="Ask this question">
                  <ArrowUp size={16} />
                </button>
              </div>
              <p className="mt-2 text-xs text-faint">Answers use {company} data only. Questions can read, never change anything.</p>
              {left !== null && <p className="mt-1 text-xs text-muted" aria-live="polite">{left} custom question{left === 1 ? "" : "s"} left</p>}
            </form>

            <div className="px-5 pb-3 flex flex-wrap gap-2 shrink-0">
              {suggestions.map((s) => (
                <button key={s} onClick={() => ask(s)} disabled={busy}
                  className="text-left text-[0.8125rem] rounded-full border border-line px-3 py-1.5 text-muted hover:text-text hover:border-faint transition-colors disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto px-5" aria-live="polite">
              {items.length === 0 && <p className="text-sm text-faint py-6">Pick a question above or type your own. Each answer shows the query it ran.</p>}
              {items.map((it) => it.outcome
                ? <AnswerCard key={it.id} question={it.question} outcome={it.outcome} company={company} />
                : <Pending key={it.id} question={it.question} />)}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function Pending({ question }: { question: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, []);
  return (
    <div className="border-b border-line py-5" aria-busy="true">
      <p className="text-sm font-medium">{question}</p>
      <div className="mt-3 space-y-2">
        <div className="h-3.5 w-3/4 rounded bg-surface-2 animate-pulse" />
        <div className="h-3.5 w-1/2 rounded bg-surface-2 animate-pulse" />
      </div>
      <p className="mt-3 text-xs text-faint">{slow ? "Still working. This can take up to half a minute." : "Writing the query and checking it…"}</p>
    </div>
  );
}
