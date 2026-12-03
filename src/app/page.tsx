import { redirect } from "next/navigation";
import { EnterButtons } from "@/components/EnterButtons";
import { AS_OF } from "@/core/demo";
import { getSession } from "@/lib/session";
import { generate } from "../../db/seed/generate";

export default async function Landing({ searchParams }: { searchParams: Promise<{ ended?: string; stay?: string }> }) {
  const sp = await searchParams;
  // If the database is down the landing page still shows; entering then explains the outage.
  if (!sp.stay && (await getSession().catch(() => null))) redirect("/tickets");
  const asOf = new Date(`${AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <main id="main" className="min-h-dvh flex flex-col">
      <div className="max-w-5xl w-full mx-auto px-5 sm:px-8 pt-16 sm:pt-24 pb-16 grid lg:grid-cols-[1.1fr_1fr] gap-12 items-center flex-1 [&>*]:min-w-0">
        <div>
          <p className="font-semibold tracking-tight text-lg">FieldDesk</p>
          <h1 className="mt-6 text-4xl sm:text-5xl font-semibold tracking-tight leading-[1.08]">AI answers inside a field‑service app, each company sealed to its own data</h1>
          <p className="mt-5 text-lg text-muted max-w-xl">
            Click AI summary on a ticket, or ask a question in plain English and get the number, a chart and the exact SQL that ran.
            Two fake companies share one Postgres database; row‑level security keeps them apart.
          </p>
          {sp.ended && <p className="mt-6 text-sm rounded-panel bg-surface-2 px-4 py-3">Your demo session ended, so its private copy was deleted. Enter again for a fresh one.</p>}
          <EnterButtons />
          <p className="mt-4 text-sm text-faint">No sign-up. You get a private copy of both companies for 24 hours. Demo data as of {asOf}.</p>
        </div>
        <Preview />
      </div>
      <footer className="border-t border-line">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-6 text-sm text-faint flex flex-wrap gap-x-6 gap-y-2">
          <span>Portfolio demo · all data invented</span>
          <span>Also available to Claude Desktop through MCP (Admin › Connect via MCP)</span>
        </div>
      </footer>
    </main>
  );
}

/** What the product looks like answering, drawn from the real demo answer. */
function Preview() {
  // Computed from the seed, so the example is the real answer, not a typed-in one.
  const a = generate("a");
  const n = new Map<string, number>();
  for (const k of a.tickets) if (k.closedAt?.toISOString().startsWith("2026-10")) { const t = a.technicians[k.technicianId! - 1]!.name; n.set(t, (n.get(t) ?? 0) + 1); }
  const rows = [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 4);
  const top = rows[0]!;
  return (
    <figure className="card p-5 max-lg:max-w-md min-w-0" aria-label="Example answer">
      <p className="text-sm font-medium">Which technicians closed the most tickets last month?</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className="chip text-shield border-shield/30 bg-shield-soft">Northwind Repairs only</span>
        <span className="chip">Read-only</span>
      </div>
      <p className="mt-3 text-[0.9375rem]">{top[0]} closed the most tickets last month, with {top[1]}.</p>
      <ol className="mt-4 space-y-1.5">
        {rows.map(([n, v], i) => (
          <li key={n} className="grid grid-cols-[minmax(0,8.5rem)_1fr_2rem] items-center gap-3 text-sm">
            <span className="text-muted truncate">{n}</span>
            <span className="h-5 rounded-[4px] bg-surface-2 overflow-hidden"><span className={`block h-full rounded-[4px] ${i === 0 ? "bg-accent" : "bg-[color-mix(in_srgb,var(--accent)_32%,var(--surface-2))]"}`} style={{ width: `${(v / top[1]) * 100}%` }} /></span>
            <span className={`tabular text-right ${i === 0 ? "font-semibold" : "text-muted"}`}>{v}</span>
          </li>
        ))}
      </ol>
      <pre className="mt-4 rounded-panel bg-surface-2 p-3 text-muted overflow-x-auto">{`SELECT t.name, count(*) AS closed
FROM tickets k JOIN technicians t
  ON t.id = k.technician_id
WHERE k.closed_at >= '2026-10-01'
  AND k.closed_at <  '2026-11-01'
GROUP BY t.name ORDER BY closed DESC`}</pre>
    </figure>
  );
}
