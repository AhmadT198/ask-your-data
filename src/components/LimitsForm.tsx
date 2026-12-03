"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "./Toast";

export function LimitsForm({ perMinute, perDay }: { perMinute: number; perDay: number }) {
  const [m, setM] = useState(String(perMinute));
  const [d, setD] = useState(String(perDay));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    const r = await fetch("/api/admin/limits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ perMinute: Number(m), perDay: Number(d) }) });
    setBusy(false);
    if (r.ok) { toast({ title: "Limits saved", detail: "They apply to the next question." }); router.refresh(); }
    else setError((await r.json().catch(() => null))?.message ?? "Couldn't save. Please try again.");
  }
  return (
    <form onSubmit={save} className="mt-6 max-w-sm space-y-5">
      <div>
        <label htmlFor="pm" className="text-sm font-medium">Questions per person per minute</label>
        <input id="pm" type="number" min={1} max={60} required value={m} onChange={(e) => setM(e.target.value)} className="field mt-1.5 tabular" />
        <p className="mt-1 text-xs text-faint">1 to 60. Try 2, then ask quickly in the Ask panel to see the limit message.</p>
      </div>
      <div>
        <label htmlFor="pd" className="text-sm font-medium">Questions per company per day</label>
        <input id="pd" type="number" min={1} max={1000} required value={d} onChange={(e) => setD(e.target.value)} className="field mt-1.5 tabular" />
        <p className="mt-1 text-xs text-faint">1 to 1,000.</p>
      </div>
      {error && <p className="text-sm text-warn" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save limits"}</button>
    </form>
  );
}
