"use client";

import { Check, Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { TokenInfo } from "@/core/mcp/tokens";
import { desktopConfig } from "@/core/mcp/snippet";
import { useToast } from "./Toast";

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-quiet !py-1 text-sm" aria-label={label}
      onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); }}>
      {done ? <Check size={15} className="text-good" aria-hidden /> : <Copy size={15} aria-hidden />}{done ? "Copied" : "Copy"}
    </button>
  );
}

export function McpConnect({ endpoint, tokens }: { endpoint: string; tokens: TokenInfo[] }) {
  const [name, setName] = useState("Claude Desktop");
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await fetch("/api/admin/tokens", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    setBusy(false);
    const body = await r.json().catch(() => null);
    if (r.ok && body?.token) { setFresh(body.token); router.refresh(); }
    else toast({ title: "Token not created", detail: body?.message ?? "Please try again.", tone: "warn" });
  }
  async function revoke(id: string, label: string) {
    if (!confirm(`Revoke “${label}”? Anything using it stops working at once.`)) return;
    const r = await fetch(`/api/admin/tokens/${id}`, { method: "DELETE" });
    if (r.ok) { toast({ title: "Token revoked", detail: label }); router.refresh(); }
    else toast({ title: "Not revoked", detail: (await r.json().catch(() => null))?.message, tone: "warn" });
  }

  const snippet = desktopConfig(endpoint, fresh ?? "PASTE-YOUR-TOKEN-HERE");
  const active = tokens.filter((t) => !t.revokedAt);
  return (
    <div className="mt-8 space-y-10 max-w-3xl">
      <section>
        <h2 className="font-display text-lg font-bold">1. Endpoint</h2>
        <div className="mt-2 flex items-center gap-2 rounded-panel bg-inset pl-3 pr-1 py-1">
          <code className="flex-1 truncate">{endpoint}</code><CopyButton text={endpoint} label="Copy the endpoint" />
        </div>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold">2. Token</h2>
        {fresh ? (
          <div className="mt-2 rounded-panel border border-accent/40 bg-accent-soft p-3">
            <p className="text-sm text-accent-text font-medium">Copy this token now. It isn&apos;t shown again.</p>
            <div className="mt-2 flex items-center gap-2"><code className="flex-1 truncate">{fresh}</code><CopyButton text={fresh} label="Copy the token" /></div>
          </div>
        ) : (
          <form onSubmit={create} className="mt-2 flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-48">
              <label htmlFor="tname" className="text-sm text-muted">Name, so you can tell tokens apart</label>
              <input id="tname" className="field mt-1" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </div>
            <button className="btn btn-primary" disabled={busy}>{busy ? "Creating…" : "Create token"}</button>
          </form>
        )}
      </section>

      <section>
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">3. Claude Desktop config</h2>
          <CopyButton text={snippet} label="Copy the Claude Desktop config" />
        </div>
        <p className="mt-1 text-sm text-muted">In Claude Desktop: Settings → Developer → Edit Config, paste this into <code>claude_desktop_config.json</code>, then restart. It needs Node.js; Claude Desktop starts the small <code>mcp-remote</code> bridge, which adds your token to each request.</p>
        <pre className="mt-3 rounded-panel bg-inset p-4 overflow-x-auto text-muted">{snippet}</pre>
        <p className="mt-2 text-sm text-muted">Then ask Claude: “Using ask-your-data, which technicians closed the most tickets last month?”</p>
        <details className="mt-3 text-sm text-muted">
          <summary className="cursor-pointer text-text">Using a custom connector instead</summary>
          <p className="mt-2">If your Claude account shows a <em>Request headers</em> section under Settings → Connectors → Add custom connector (a beta, not on every account): enter the endpoint, choose No sign-in, and add the header <code>authorization</code> with the value <code>Bearer</code> followed by a space and your token.</p>
        </details>
      </section>

      <section>
        <h2 className="font-display text-lg font-bold">Tokens</h2>
        {tokens.length === 0 ? <p className="mt-2 text-sm text-muted">No tokens yet.</p> : (
          <table className="mt-2 w-full text-sm">
            <thead><tr className="text-left text-faint"><th className="font-medium py-2 pr-4">Name</th><th className="font-medium py-2 pr-4">Ends in</th><th className="font-medium py-2 pr-4">Last used</th><th className="py-2" /></tr></thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} className="border-t border-line">
                  <td className="py-2.5 pr-4">{t.name}</td>
                  <td className="py-2.5 pr-4 tabular text-muted whitespace-nowrap">…{t.hint}</td>
                  <td className="py-2.5 pr-4 text-muted">{t.revokedAt ? "Revoked" : t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "Not yet"}</td>
                  <td className="py-2.5 text-right">{!t.revokedAt && <button className="btn btn-danger !py-1 text-sm" onClick={() => revoke(t.id, t.name)}>Revoke token</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {active.length > 0 && <p className="mt-2 text-xs text-faint">Tokens stop working when this demo copy expires.</p>}
      </section>
    </div>
  );
}
