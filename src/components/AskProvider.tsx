"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { AskOutcome } from "@/core/ask/ask";

/** One question and its answer. `at`: when the answer arrived. */
export type Turn = { id: number; question: string; outcome: AskOutcome | null; at?: number };
type Chat = { turns: Turn[]; busy: boolean; left: number | null; ask: (q: string) => Promise<void> };

const KEY = "ask-your-data:chat";
const Ctx = createContext<Chat | null>(null);

export function useChat() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useChat needs AskProvider");
  return c;
}

/** A new demo copy starts with an empty conversation. */
export function forgetChat() {
  try { sessionStorage.removeItem(KEY); } catch { /* storage blocked: nothing was kept */ }
}

/** Holds the conversation above the pages, so opening a ticket and coming back keeps it. A reload keeps it too. */
export function AskProvider({ customLeft, children }: { customLeft: number | null; children: React.ReactNode }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(customLeft); // null: this deployment has no custom-question allowance to show
  const asking = useRef(false);
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const kept: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(kept) && kept.length) setTurns((now) => (now.length ? now : (kept as Turn[]).filter((t) => t?.outcome)));
    } catch { /* unreadable or blocked storage: start empty */ }
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current || !turns.length) return;
    try { sessionStorage.setItem(KEY, JSON.stringify(turns.filter((t) => t.outcome).slice(-20))); } catch { /* full or blocked: only lasts until a reload */ }
  }, [turns]);

  const ask = useCallback(async (question: string) => {
    const q = question.trim();
    if (!q || asking.current) return;
    asking.current = true;
    const id = Date.now();
    const answer = (outcome: AskOutcome) => setTurns((xs) => xs.map((x) => (x.id === id ? { ...x, outcome, at: Date.now() } : x)));
    setTurns((xs) => [...xs, { id, question: q, outcome: null }]);
    setBusy(true);
    try {
      const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q }) });
      const body = await r.json().catch(() => null);
      const outcome: AskOutcome = body && typeof body.kind === "string" ? body
        : { kind: "failed", message: body?.message ?? "Something went wrong on our side. Please try again." };
      answer(outcome);
      if ("customLeft" in outcome && typeof outcome.customLeft === "number") setLeft(outcome.customLeft);
    } catch {
      answer({ kind: "failed", message: "The connection dropped before the answer arrived. Please try again." });
    } finally {
      asking.current = false;
      setBusy(false);
    }
  }, []);

  return <Ctx.Provider value={{ turns, busy, left, ask }}>{children}</Ctx.Provider>;
}
