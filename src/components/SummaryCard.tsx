"use client";

import { motion } from "motion/react";
import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { SummaryOutcome } from "@/core/summary/summary";
import { LABEL, type Status } from "@/core/summary/status";
import { Chip } from "./Badges";
import { useToast } from "./Toast";

/** AI summary of the ticket, and the confirmed status change it may suggest. */
export function SummaryCard({ ticketId, status, version }: { ticketId: number; status: Status; version: number }) {
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [out, setOut] = useState<SummaryOutcome | null>(null);
  const [applying, setApplying] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const router = useRouter();

  async function summarize() {
    setState("loading");
    try {
      const r = await fetch(`/api/tickets/${ticketId}/summary`, { method: "POST" });
      const body = await r.json().catch(() => null);
      setOut(body?.kind ? body : { kind: "unavailable", message: body?.message ?? "Something went wrong on our side. Please try again." });
    } catch {
      setOut({ kind: "unavailable", message: "The connection dropped before the summary arrived. Please try again." });
    }
    setState("done");
  }

  async function apply(to: Status, seen: number) {
    setApplying(true);
    try {
      const r = await fetch(`/api/tickets/${ticketId}/status`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, version: seen }) });
      const body = await r.json().catch(() => null);
      dialog.current?.close();
      if (body?.kind === "applied" || body?.kind === "already") {
        toast({ title: `Status changed to ${LABEL[to]}`, detail: "Recorded in the audit log." });
        setOut(null); setState("idle");
        router.refresh();
      } else toast({ title: "Status not changed", detail: body?.message ?? "Please try again.", tone: "warn" });
    } finally { setApplying(false); }
  }

  const s = out?.kind === "summary" ? out : null;
  return (
    <section className="card p-5" aria-labelledby="summary-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="summary-title" className="font-display text-lg font-bold flex items-center gap-2"><Sparkles size={16} className="text-accent" aria-hidden />AI summary</h2>
        {s && <Chip tone={s.source === "recorded" ? "warn" : "neutral"}>{s.source === "recorded" ? "Recorded" : "Live"}</Chip>}
      </div>

      {state === "idle" && (
        <>
          <p className="mt-2 text-sm text-muted">Reads the whole thread and says where the ticket stands, what to do next, and which status fits.</p>
          <button className="btn btn-primary mt-4 w-full justify-center" onClick={summarize}>Summarize ticket</button>
        </>
      )}
      {state === "loading" && (
        <div className="mt-4 space-y-2" aria-busy="true" aria-live="polite">
          <div className="h-3.5 rounded bg-inset animate-pulse" /><div className="h-3.5 w-5/6 rounded bg-inset animate-pulse" /><div className="h-3.5 w-2/3 rounded bg-inset animate-pulse" />
          <p className="pt-1 text-xs text-faint">Reading the thread. This takes about 5 to 15 seconds.</p>
        </div>
      )}
      {state === "done" && out && out.kind !== "summary" && (
        <div className="mt-3" role="status">
          <p className="text-sm text-muted">{out.message}</p>
          <button className="btn btn-ghost mt-2 -ml-3" onClick={summarize}>Try again</button>
        </div>
      )}
      {s && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }} aria-live="polite">
          <p className="mt-3 text-[0.9375rem] leading-relaxed">{s.summary}</p>
          <h3 className="mt-4 text-sm font-medium">Next step</h3>
          <p className="mt-1 text-sm">{s.nextStep}</p>
          <h3 className="mt-4 text-sm font-medium">Suggested status</h3>
          {s.suggested ? (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm"><span className="text-muted">{LABEL[s.current]}</span> → <span className="font-medium">{LABEL[s.suggested]}</span></p>
              <button className="btn btn-primary" onClick={() => dialog.current?.showModal()}>Apply status</button>
            </div>
          ) : (
            <p className="mt-1 text-sm text-muted">Keep it as {LABEL[status]}. {s.note ?? ""}</p>
          )}
          <p className="mt-4 text-xs text-faint">A suggestion only. Nothing changes until you confirm.</p>
          {s.suggested && (
            <dialog ref={dialog} className="card text-text p-6 max-w-md w-[calc(100%-2rem)] backdrop:bg-black/30 m-auto">
              <h3 className="font-display text-xl font-bold">Change the status to {LABEL[s.suggested]}?</h3>
              <p className="mt-2 text-sm text-muted">Ticket #{ticketId} goes from {LABEL[s.current]} to {LABEL[s.suggested]}. The change is recorded in the audit log.</p>
              <div className="mt-5 flex flex-wrap-reverse justify-end gap-2">
                <button className="btn btn-quiet" onClick={() => dialog.current?.close()} autoFocus>Keep {LABEL[s.current]}</button>
                <button className="btn btn-primary !whitespace-normal" disabled={applying} onClick={() => apply(s.suggested!, s.version)}>{applying ? "Changing…" : `Change to ${LABEL[s.suggested]}`}</button>
              </div>
            </dialog>
          )}
        </motion.div>
      )}
    </section>
  );
}
