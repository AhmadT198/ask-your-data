import { redirect } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Braid } from "@/components/braid/Braid";
import { MotionToggle } from "@/components/braid/motion-setting";
import { EnterDemo } from "@/components/EnterDemo";
import { AS_OF } from "@/core/demo";
import { getSession } from "@/lib/session";
import { generate } from "../../db/seed/generate";

export default async function Landing({ searchParams }: { searchParams: Promise<{ ended?: string; stay?: string }> }) {
  const sp = await searchParams;
  // If the database is down the landing page still shows; entering then explains the outage.
  if (!sp.stay && (await getSession().catch(() => null))) redirect("/ask");
  const asOf = new Date(`${AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <>
      <header className="sticky top-0 z-30 glass glass-strong glass-bar">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 h-14 flex items-center gap-x-5">
          <p className="font-display text-[1.25rem] sm:text-[1.375rem] font-bold mr-auto whitespace-nowrap">Ask Your Data</p>
          <MotionToggle />
          <span className="max-sm:hidden text-[0.8125rem] text-muted">Portfolio demo</span>
        </div>
      </header>
      <main id="main">
        <div className="relative isolate overflow-hidden">
          <Braid clearOf="lead" />
          <div className="max-w-6xl w-full mx-auto px-5 sm:px-6 pt-10 sm:pt-14 pb-24 lg:min-h-[calc(100dvh-3.5rem)] grid lg:grid-cols-[1fr_1.05fr] gap-10 lg:gap-16 content-start items-start [&>*]:min-w-0">
            <div id="lead">
              <h1 className="font-display text-[2.625rem] sm:text-[3.75rem] font-extrabold leading-[1.03]">Ask your business data questions in plain English</h1>
              <p className="mt-5 text-lg sm:text-xl max-w-xl">Get the answer, a chart and the source query. Nothing in your data can be changed by a question.</p>
              {sp.ended && <p className="mt-6 rounded-panel bg-surface px-4 py-3">Your demo session ended, so its private copy was deleted. Enter again for a fresh one.</p>}
              <EnterDemo />
              <p className="mt-4 text-muted max-w-xl">No sign-up. Your changes are private and reset after 24 hours. This demo uses invented data, and its &quot;today&quot; is {asOf}.</p>
            </div>
            <Preview />
          </div>
        </div>
        <Fit />
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-6 text-sm text-muted flex flex-wrap gap-x-6 gap-y-2">
          <span>Portfolio demo · all data invented</span>
          <span>Also available to Claude Desktop through MCP (Admin › Connect via MCP)</span>
        </div>
      </footer>
    </>
  );
}

const FIT: [string, string][] = [
  ["Customisable", "The tables it can read, the wording, the suggested questions, the limits and the look."],
  ["Works directly with", "PostgreSQL, including Supabase."],
  ["With extra work", "MySQL and SQL Server need an adapter. Spreadsheets, MongoDB and other apps can be synced into PostgreSQL."],
];

/** What can be changed for a client, and which databases it does and doesn't work with today. */
function Fit() {
  return (
    <section className="relative bg-surface border-t border-line" aria-labelledby="fit">
      <div className="max-w-6xl mx-auto px-5 sm:px-6 py-14">
        <h2 id="fit" className="font-display text-3xl font-bold">Built to fit your data</h2>
        <dl className="mt-6 grid sm:grid-cols-3 gap-x-10 gap-y-6">
          {FIT.map(([k, v]) => (
            <div key={k}>
              <dt className="font-display text-lg font-bold">{k}</dt>
              <dd className="mt-1 text-muted">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/** What the product looks like answering, drawn from the real demo answer. */
function Preview() {
  // Computed from the seed, so the example is the real answer, not a typed-in one.
  const a = generate("a");
  const n = new Map<string, number>();
  for (const k of a.tickets) if (k.closedAt?.toISOString().startsWith("2026-10")) { const t = a.technicians[k.technicianId! - 1]!.name; n.set(t, (n.get(t) ?? 0) + 1); }
  const rows = [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 7);
  const top = rows[0]!;
  return (
    <figure className="glass rounded-card px-5 py-5 sm:px-8 sm:py-7 min-w-0" aria-label="Example answer">
      <p className="text-muted font-semibold">Which technicians closed the most tickets last month?</p>
      <p className="mt-1.5 font-display text-[1.375rem] sm:text-[1.625rem] font-bold leading-tight">{top[0]} closed the most tickets last month, with {top[1]}.</p>
      <ol className="mt-5 space-y-2">
        {rows.map(([n, v], i) => (
          <li key={n} className="grid grid-cols-[1fr_auto] sm:grid-cols-[10.5rem_1fr_2rem] items-center gap-x-3 gap-y-0.5">
            <span className={`truncate max-sm:col-span-2 ${i === 0 ? "font-semibold" : ""}`}>{n}</span>
            <span className="h-4 sm:h-[1.375rem] rounded-[7px] bg-track overflow-hidden"><span className={`block h-full rounded-[7px] ${i === 0 ? "bg-highlight" : "bg-bar"}`} style={{ width: `${(v / top[1]) * 100}%` }} /></span>
            <span className={`tabular text-right ${i === 0 ? "font-bold" : "font-semibold"}`}>{v}</span>
          </li>
        ))}
      </ol>
      <details className="group mt-3">
        <summary className="inline-flex items-center gap-1.5 cursor-pointer list-none [&::-webkit-details-marker]:hidden min-h-11 font-semibold">
          <ChevronDown size={15} className="transition-transform group-open:rotate-180" aria-hidden />Show query
        </summary>
        <pre className="mt-2 rounded-panel bg-inset p-4 overflow-x-auto">{`SELECT t.name, count(*) AS closed
FROM tickets k JOIN technicians t
  ON t.id = k.technician_id
WHERE k.closed_at >= '2026-10-01'
  AND k.closed_at <  '2026-11-01'
GROUP BY t.name ORDER BY closed DESC`}</pre>
      </details>
    </figure>
  );
}
