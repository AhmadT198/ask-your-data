"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { forgetChat } from "./AskProvider";
import { Turnstile, turnstileEnabled, type HumanProblem } from "./Turnstile";

export function EnterDemo() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [check, setCheck] = useState(0);
  const onProblem = useCallback((p: HumanProblem) => setError(p === "refused" ? "Cloudflare couldn't confirm this browser is used by a person. Another browser, or turning off a VPN, usually helps." : "The bot check didn't finish. Please try again."), []);
  const noop = useCallback(() => {}, []);

  async function enter() {
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/demo/enter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ turnstile: token }) });
      if (r.ok) { forgetChat(); router.push("/ask"); return; }
      setError((await r.json().catch(() => null))?.message ?? "The demo couldn't start. Please try again.");
      setToken(null); setCheck((c) => c + 1); // a bot-check token works once
    } catch {
      setError("The connection dropped. Please try again.");
    }
    setBusy(false);
  }

  return (
    <div className="mt-7">
      <button className="btn btn-primary !px-7 !py-3.5 text-lg" onClick={enter} disabled={busy || (turnstileEnabled && !token)}>
        {busy ? "Preparing your copy…" : "Try the demo"}
      </button>
      <div className="mt-3"><Turnstile key={check} onToken={setToken} onProblem={onProblem} onInteractive={noop} /></div>
      {error && <p className="mt-3 text-sm text-warn max-w-xl" role="alert">{error}</p>}
    </div>
  );
}
