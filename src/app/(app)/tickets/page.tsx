import Link from "next/link";
import { listTickets, PAGE } from "@/core/data/tickets";
import { AS_OF } from "@/core/demo";
import { LABEL, STATUSES } from "@/core/summary/status";
import { StatusPill } from "@/components/StatusPill";
import { pageSession } from "@/lib/page";

const ago = (iso: string) => {
  const d = (Date.parse(`${AS_OF}T00:00:00Z`) - Date.parse(iso)) / 864e5; // the demo's "today"
  return d < 1 ? "today" : d < 2 ? "yesterday" : d < 30 ? `${Math.floor(d)} days ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};

export default async function TicketsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string }> }) {
  const s = await pageSession();
  const sp = await searchParams;
  const status = sp.status === "all" ? "" : sp.status && (STATUSES as readonly string[]).includes(sp.status) ? sp.status : "open";
  const page = Math.min(1000, Math.max(1, Math.trunc(Number(sp.page)) || 1)); // a page past the end just shows no rows
  const { rows, total, counts } = await listTickets(s.tenantId, { status, q: sp.q, page });
  const open = Object.entries(counts).filter(([k]) => k !== "completed" && k !== "cancelled").reduce((n, [, v]) => n + v, 0);
  const all = Object.values(counts).reduce((n, v) => n + v, 0);
  const tabs: [string, string, number][] = [["open", "Open", open], ...(["new", "scheduled", "in_progress", "waiting_parts", "waiting_customer"] as const).map((k) => [k, LABEL[k], counts[k] ?? 0] as [string, string, number]), ["completed", "Completed", counts.completed ?? 0], ["all", "All", all]];
  const href = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const v = { status: status || "all", q: sp.q, ...o };
    for (const [k, x] of Object.entries(v)) if (x !== undefined && x !== "" && !(k === "status" && x === "open") && !(k === "page" && Number(x) === 1)) p.set(k, String(x));
    return `/tickets${p.size ? `?${p}` : ""}`;
  };
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[1.75rem] leading-tight font-bold">Tickets</h1>
          <p className="text-sm text-muted mt-1 tabular">{open} open of {all}</p>
        </div>
        <form action="/tickets" className="w-full sm:w-72">
          <input type="hidden" name="status" value={status || "all"} />
          <label htmlFor="q" className="sr-only">Search tickets</label>
          <input id="q" name="q" defaultValue={sp.q} placeholder="Search subject, customer or number" className="field" />
        </form>
      </div>
      <nav className="mt-6 flex gap-1 overflow-x-auto [scrollbar-width:none] border-b border-line" aria-label="Filter by status">
        {tabs.map(([k, label, n]) => {
          const active = (status || "all") === k;
          return (
            <Link key={k} href={href({ status: k, page: undefined })} aria-current={active ? "page" : undefined}
              className={`px-3 py-2 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${active ? "border-accent text-text" : "border-transparent text-muted hover:text-text"}`}>
              {label} <span className="text-faint tabular">{n}</span>
            </Link>
          );
        })}
      </nav>
      {rows.length === 0 ? (
        <p className="py-16 text-center text-muted">No tickets match{sp.q ? ` “${sp.q}”` : ""}. <Link className="text-accent-text" href="/tickets?status=all">Show all tickets</Link></p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-faint">
                <th className="font-medium py-3 pr-4 w-16">#</th><th className="font-medium py-3 pr-4">Subject</th>
                <th className="font-medium py-3 pr-4 max-md:hidden">Customer</th><th className="font-medium py-3 pr-4">Status</th>
                <th className="font-medium py-3 pr-4 max-lg:hidden">Technician</th><th className="font-medium py-3 text-right max-sm:hidden">Updated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="border-t border-line hover:bg-surface-2/60 transition-colors">
                  <td className="py-3 pr-4 tabular text-faint">{t.id}</td>
                  <td className="py-3 pr-4">
                    <Link href={`/tickets/${t.id}`} className="font-medium hover:text-accent-text after:absolute after:inset-0 relative">{t.subject}</Link>
                    {(t.priority === "urgent" || t.priority === "high") && <span className={`ml-2 text-xs ${t.priority === "urgent" ? "text-warn" : "text-faint"}`}>{t.priority}</span>}
                    <div className="md:hidden text-xs text-muted mt-0.5">{t.customer}</div>
                  </td>
                  <td className="py-3 pr-4 text-muted max-md:hidden">{t.customer}</td>
                  <td className="py-3 pr-4"><StatusPill status={t.status} /></td>
                  <td className="py-3 pr-4 text-muted max-lg:hidden">{t.technician ?? <span className="text-faint">Unassigned</span>}</td>
                  <td className="py-3 text-right text-faint whitespace-nowrap max-sm:hidden tabular">{ago(t.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > PAGE && (
        <div className="mt-6 flex items-center justify-between text-sm text-muted tabular">
          <span>{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, total)} of {total}</span>
          <span className="flex gap-1">
            {page > 1 && <Link className="btn btn-quiet" href={href({ page: page - 1 })}>Previous page</Link>}
            {page * PAGE < total && <Link className="btn btn-quiet" href={href({ page: page + 1 })}>Next page</Link>}
          </span>
        </div>
      )}
    </>
  );
}
