"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { Turnstile, turnstileEnabled, type HumanProblem } from "./Turnstile";

const COMPANIES = [
  { slot: "a" as const, name: "Northwind Repairs", label: "Tenant A", trade: "Appliance and plumbing repair" },
  { slot: "b" as const, name: "Brightline HVAC", label: "Tenant B", trade: "Heating and cooling" },
];

export function EnterButtons() {
  const router = useRouter();
  const [busy, setBusy] = useState<"a" | "b" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [check, setCheck] = useState(0);
  const onProblem = useCallback((p: HumanProblem) => setError(p === "refused" ? "Cloudflare couldn't confirm this browser is used by a person. Another browser, or turning off a VPN, usually helps." : "The bot check didn't finish. Please try again."), []);
  const noop = useCallback(() => {}, []);

  async function enter(slot: "a" | "b") {
    setBusy(slot); setError(null);
    try {
      const r = await fetch("/api/demo/enter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slot, turnstile: token }) });
      if (r.ok) { router.push("/tickets"); return; }
      setError((await r.json().catch(() => null))?.message ?? "The demo couldn't start. Please try again.");
      setToken(null); setCheck((c) => c + 1); // a bot-check token works once
    } catch {
      setError("The connection dropped. Please try again.");
    }
    setBusy(null);
  }

  const waiting = turnstileEnabled && !token;
  return (
    <div className="mt-8">
      <div className="grid sm:grid-cols-2 gap-3 max-w-xl">
        {COMPANIES.map((c) => (
          <button key={c.slot} onClick={() => enter(c.slot)} disabled={!!busy || waiting}
            className="group flex flex-col items-start text-left card px-5 py-4 transition-[border-color,transform] hover:border-accent active:scale-[0.985] disabled:opacity-60 focus-visible:border-accent">
            <span className="block text-xs text-faint">{c.label} · {c.trade}</span>
            <span className="mt-1 block font-semibold">Enter as {c.name}</span>
            <span className="mt-1 block text-sm text-accent-text">{busy === c.slot ? "Preparing your copy…" : "Open the tickets"}</span>
          </button>
        ))}
      </div>
      <div className="mt-3"><Turnstile key={check} onToken={setToken} onProblem={onProblem} onInteractive={noop} /></div>
      {error && <p className="mt-3 text-sm text-warn max-w-xl" role="alert">{error}</p>}
    </div>
  );
}
