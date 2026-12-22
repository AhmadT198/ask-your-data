import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { auditLog } from "@/core/data/admin";
import { LABEL, type Status } from "@/core/summary/status";
import { pageSession } from "@/lib/page";

const ACTION: Record<string, string> = {
  ask: "Question", query: "MCP query", get_ticket: "MCP ticket read", summary: "AI summary", status_change: "Status change",
  token_created: "MCP token created", token_revoked: "MCP token revoked", limits_changed: "Limits changed",
};
const OUTCOME: Record<string, string> = { ok: "Done", blocked: "Protected", limited: "Rate-limited", failed: "Not answered" };

const status = (s: unknown) => LABEL[s as Status] ?? String(s);
function what(a: { action: string; detail: Record<string, unknown> }) {
  const d = a.detail;
  if (a.action === "status_change") return `Ticket #${d.ticket}: ${status(d.from)} → ${status(d.to)}`;
  if (a.action === "summary" || a.action === "get_ticket") return `Ticket #${d.ticket}`;
  if (a.action.startsWith("token")) return `${d.name} (…${d.hint})`;
  if (a.action === "limits_changed") return `${(d.to as Record<string, number>)?.asks_per_minute}/min, ${(d.to as Record<string, number>)?.asks_per_day}/day`;
  return String(d.question ?? d.sql ?? "").slice(0, 160);
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ outcome?: string }> }) {
  const s = await pageSession();
  const outcome = (await searchParams).outcome;
  const filter = outcome && OUTCOME[outcome] ? outcome : undefined;
  const rows = await auditLog(s.tenantId, filter);
  return (
    <>
      <h1 className="font-display text-[1.75rem] leading-tight font-bold">Audit log</h1>
      <p className="mt-1 text-sm text-muted">Every question, query, summary, status change and token event for this company. Newest first.</p>
      <nav className="mt-5 flex flex-wrap gap-1 text-[0.9375rem]" aria-label="Filter by outcome">
        {[["", "All"], ["blocked", "Protected"], ["limited", "Rate-limited"], ["failed", "Not answered"]].map(([k, label]) => (
          <Link key={k} href={k ? `/admin/audit?outcome=${k}` : "/admin/audit"} aria-current={(filter ?? "") === k ? "page" : undefined}
            className={`px-3 py-1.5 rounded-control whitespace-nowrap ${(filter ?? "") === k ? "bg-ink-fill text-on-ink font-semibold" : "text-muted hover:text-text"}`}>{label}</Link>
        ))}
      </nav>
      {rows.length === 0 ? <p className="py-12 text-muted">Nothing here yet. Ask a question or summarize a ticket, and it shows up here.</p> : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-faint"><th className="font-medium py-2 pr-4">When</th><th className="font-medium py-2 pr-4">Who</th><th className="font-medium py-2 pr-4">What</th><th className="font-medium py-2 pr-4">Detail</th><th className="font-medium py-2">Outcome</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="py-2.5 pr-4 whitespace-nowrap tabular text-faint">{new Date(r.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                  <td className="py-2.5 pr-4 whitespace-nowrap text-muted">{r.actor.replace(/^web:/, "").replace(/^mcp:/, "MCP · ")}</td>
                  <td className="py-2.5 pr-4 whitespace-nowrap">{ACTION[r.action] ?? r.action}</td>
                  <td className="py-2.5 pr-4 text-muted max-w-md">{what(r)}</td>
                  <td className="py-2.5 whitespace-nowrap">
                    {r.outcome === "blocked" ? <span className="inline-flex items-center gap-1 text-shield"><ShieldCheck size={14} aria-hidden />Protected</span>
                      : <span className={r.outcome === "ok" ? "text-muted" : r.outcome === "limited" ? "text-warn" : "text-faint"}>{OUTCOME[r.outcome]}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
