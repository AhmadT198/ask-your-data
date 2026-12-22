"use client";

import { ArrowUp, ChevronDown, FileSpreadsheet, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AnswerCard } from "./AnswerCard";
import { useChat } from "./AskProvider";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The Ask page: a conversation, oldest first, with the question box fixed at the bottom. */
export function AskChat({ company, suggestions, fromSpreadsheet = [] }: { company: string; suggestions: string[]; fromSpreadsheet?: string[] }) {
  const { turns, busy, left, ask } = useChat();
  const [text, setText] = useState("");
  const [more, setMore] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastTurn = useRef<HTMLDivElement>(null);
  const last = turns.at(-1), answered = Boolean(last?.outcome), first = useRef(true);

  // A touch keyboard would cover the page, so only a mouse or trackpad gets the cursor in the box.
  useEffect(() => { if (matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true }); }, []);
  // Bring the newest question to the top, then again once its answer has made the page long enough.
  useEffect(() => {
    if (!last) return;
    const turn = lastTurn.current, question = turn?.firstElementChild;
    // A very long question would push its answer off the screen, so then the answer itself goes to the top.
    const tall = answered && question && question.clientHeight > innerHeight * 0.3;
    (tall ? turn?.lastElementChild : turn)?.scrollIntoView({ block: "start", behavior: first.current || calm() ? "auto" : "smooth" });
    first.current = false;
  }, [last?.id, answered]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (q: string) => { if (busy || !q.trim()) return; setMore(false); ask(q); };
  const sendTyped = () => { if (busy || !text.trim()) return; send(text); setText(""); };
  const asked = new Set(turns.map((t) => t.question));
  const fresh = suggestions.filter((s) => !asked.has(s));
  const next = (fresh.length ? fresh : suggestions).slice(0, 2);

  return (
    <div className="mx-auto max-w-[860px] ask-room">
      <section className="glass rounded-card px-5 py-4 sm:px-7 sm:py-5">
        <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold leading-tight">What do you want to know about {company}?</h1>
        <p className="mt-1.5 text-muted">Answers use {company} data only. Questions can read, never change anything.</p>
        {turns.length === 0 && (
          <ul className="mt-4 grid sm:grid-cols-2 gap-2">
            {suggestions.map((s) => <Suggestion key={s} text={s} sheet={fromSpreadsheet.includes(s)} onPick={send} disabled={busy} />)}
          </ul>
        )}
      </section>

      <div role="log" aria-label="Conversation">
        {turns.map((t, i) => (
          <div key={t.id} ref={i === turns.length - 1 ? lastTurn : undefined} className="pt-6 scroll-mt-14">
            <p className="ml-auto w-fit max-w-[88%] rounded-[20px_20px_6px_20px] bg-ink-fill text-on-ink px-5 py-3 font-semibold [overflow-wrap:anywhere]"><span className="sr-only">You asked: </span>{t.question}</p>
            <div className="mt-3.5 scroll-mt-18">{t.outcome ? <AnswerCard outcome={t.outcome} at={t.at ?? 0} company={company} /> : <Pending />}</div>
          </div>
        ))}
      </div>

      <div className="dock glass glass-strong">
        {turns.length > 0 && (more ? (
          <div className="mb-2.5" id="more-questions">
            <ul className="grid sm:grid-cols-2 gap-2 max-h-[40dvh] overflow-y-auto">
              {suggestions.map((s) => <Suggestion key={s} text={s} sheet={fromSpreadsheet.includes(s)} onPick={send} disabled={busy} />)}
            </ul>
          </div>
        ) : (
          <div className="mb-2.5 flex gap-2 max-sm:hidden">
            {next.map((s) => <button key={s} type="button" className="suggest min-w-0" onClick={() => send(s)} disabled={busy}>{s}</button>)}
          </div>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); sendTyped(); }}>
          <label htmlFor="ask-input" className="sr-only">Your question</label>
          <div className="relative">
            <textarea id="ask-input" ref={input} rows={1} maxLength={500} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendTyped(); } }}
              placeholder="Type your question" className="field ask-field" />
            <button type="submit" className="btn btn-primary absolute right-1.5 bottom-1.5 !p-0 size-11 justify-center" disabled={busy || !text.trim()} aria-label="Ask this question"><ArrowUp size={20} aria-hidden /></button>
          </div>
        </form>
        <div className="mt-1 flex min-h-8 items-center justify-between gap-3 text-sm text-muted">
          <p aria-live="polite">{left !== null && `${left} custom question${left === 1 ? "" : "s"} left`}</p>
          {turns.length > 0 && (
            <button type="button" className="inline-flex items-center gap-1 min-h-8 font-semibold text-text" aria-expanded={more} aria-controls="more-questions" onClick={() => setMore((v) => !v)}>
              Suggested questions<ChevronDown size={16} className={`transition-transform ${more ? "" : "rotate-180"}`} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Suggestion({ text, sheet, onPick, disabled }: { text: string; sheet: boolean; onPick: (q: string) => void; disabled: boolean }) {
  return (
    <li className="flex">
      <button type="button" className="suggest w-full" onClick={() => onPick(text)} disabled={disabled}>
        {text}
        {sheet && <span className="mt-1 flex items-center gap-1.5 text-sm font-normal text-muted"><FileSpreadsheet size={15} aria-hidden />Uses the Excel price list</span>}
      </button>
    </li>
  );
}

function Pending() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, []);
  return (
    <div className="glass rounded-card px-5 py-5 sm:px-7 flex items-center gap-3" aria-busy="true">
      <LoaderCircle size={20} className="animate-spin shrink-0" aria-hidden />
      <p>{slow ? "Still working. This can take up to half a minute." : "Writing the query and checking it…"}</p>
    </div>
  );
}
