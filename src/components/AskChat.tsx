"use client";

import { ArrowUp, ChevronDown, FileSpreadsheet, LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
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
  const room = useRef<HTMLDivElement>(null), dock = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true); // the box stays at the bottom of the screen
  const last = turns.at(-1), answered = Boolean(last?.outcome), first = useRef(true);

  // A touch keyboard would cover the page, so only a mouse or trackpad gets the cursor in the box.
  useEffect(() => { if (matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true }); }, []);
  // The box follows the newest answer, never covering it. The answer's block fills the rest of the screen, so after a
  // short answer the box sits at the bottom, and a tall one pushes it down.
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el) return;
    const measure = () => room.current?.style.setProperty("--dock", `${el.offsetHeight}px`);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Whether the box is at its place after the last answer, not held at the bottom of the screen over the page.
  const atPlace = () => Boolean(dock.current && room.current && dock.current.getBoundingClientRect().bottom >= room.current.getBoundingClientRect().bottom - 2);
  // Opening the list there makes the page longer, so follow it: the list must not cover the answer or push the box away.
  const opening = useRef(false);
  const toggleMore = () => { opening.current = !more && atPlace(); setMore((v) => !v); };
  useEffect(() => { if (more && opening.current) scrollTo({ top: document.documentElement.scrollHeight, behavior: calm() ? "auto" : "smooth" }); }, [more]);

  // A tall answer arrived and the box waits below it. The first scroll by hand brings the box back.
  useEffect(() => {
    if (stick) return;
    const back = () => {
      const el = dock.current, from = el?.getBoundingClientRect().top ?? 0;
      flushSync(() => setStick(true));
      const by = el ? Math.min(from - el.getBoundingClientRect().top, el.offsetHeight) : 0;
      if (el && by > 0 && !calm()) el.animate([{ translate: `0 ${by}px` }, { translate: "0 0" }], { duration: 250, easing: "cubic-bezier(.22,1,.36,1)" });
    };
    const key = (e: KeyboardEvent) => { if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(e.key) && !(e.target instanceof HTMLTextAreaElement)) back(); };
    const bar = (e: PointerEvent) => { if (e.clientX >= document.documentElement.clientWidth) back(); }; // the scroll bar itself
    addEventListener("wheel", back, { passive: true });
    addEventListener("touchmove", back, { passive: true });
    addEventListener("keydown", key);
    addEventListener("pointerdown", bar);
    return () => { removeEventListener("wheel", back); removeEventListener("touchmove", back); removeEventListener("keydown", key); removeEventListener("pointerdown", bar); };
  }, [stick]);
  // Opening the query or the rows of the newest answer can make it tall too.
  const grew = (e: React.MouseEvent) => {
    const card = lastTurn.current?.lastElementChild;
    if (!card?.contains(e.target as Node)) return;
    requestAnimationFrame(() => { if (dock.current && card.getBoundingClientRect().bottom > dock.current.getBoundingClientRect().top + 1) setStick(false); });
  };
  // Bring the newest question to the top, then again once its answer has made the page long enough.
  useEffect(() => {
    if (!last) return;
    const turn = lastTurn.current, question = turn?.firstElementChild;
    // When the question and its answer don't fit on the screen together, the answer gets the room.
    const answer = turn?.lastElementChild, both = answer && question ? answer.getBoundingClientRect().bottom - question.getBoundingClientRect().top : 0;
    const tall = answered && both > innerHeight - 96; // the header, and a little air
    const space = innerHeight - (dock.current?.offsetHeight ?? 0);
    setStick(!answered || (tall ? (answer?.clientHeight ?? 0) + 72 : both + 80) <= space);
    (tall ? answer : turn)?.scrollIntoView({ block: "start", behavior: first.current || calm() ? "auto" : "smooth" });
    first.current = false;
  }, [last?.id, answered]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (q: string) => { if (busy || !q.trim()) return; setMore(false); ask(q); };
  const sendTyped = () => { if (busy || !text.trim()) return; send(text); setText(""); };
  const asked = new Set(turns.map((t) => t.question));
  const fresh = suggestions.filter((s) => !asked.has(s));
  const next = (fresh.length ? fresh : suggestions).slice(0, 2);

  return (
    <div ref={room} className={`mx-auto max-w-[860px] ask-room ${turns.length ? "ask-talk" : ""} ${stick ? "ask-stick" : ""}`}>
      <section className="glass rounded-card px-5 py-4 sm:px-7 sm:py-5">
        <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold leading-tight">What do you want to know about {company}?</h1>
        <p className="mt-1.5 text-muted">Answers use {company} data only. Questions can read, never change anything.</p>
        {turns.length === 0 && (
          <ul className="mt-4 grid sm:grid-cols-2 gap-2">
            {suggestions.map((s) => <Suggestion key={s} text={s} sheet={fromSpreadsheet.includes(s)} onPick={send} disabled={busy} />)}
          </ul>
        )}
      </section>

      <div role="log" aria-label="Conversation" onClick={grew}>
        {turns.map((t, i) => (
          <div key={t.id} ref={i === turns.length - 1 ? lastTurn : undefined} className="ask-turn pt-6 pb-5 -scroll-mt-4">
            <p className="ml-auto w-fit max-w-[88%] rounded-[20px_20px_6px_20px] bg-ink-fill text-on-ink px-5 py-3 font-semibold [overflow-wrap:anywhere]"><span className="sr-only">You asked: </span>{t.question}</p>
            <div className="mt-3.5 -scroll-mt-1">{t.outcome ? <AnswerCard outcome={t.outcome} at={t.at ?? 0} company={company} /> : <Pending />}</div>
          </div>
        ))}
      </div>

      <div ref={dock} className="dock glass glass-strong">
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
            <button type="button" className="inline-flex items-center gap-1 min-h-8 font-semibold text-text" aria-expanded={more} aria-controls="more-questions" onClick={toggleMore}>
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
