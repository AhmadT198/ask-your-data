import { usage } from "@/core/data/admin";
import { adminPageSession } from "@/lib/page";

export default async function UsagePage() {
  const s = await adminPageSession();
  if (!s) return null;
  const u = await usage(s.tenantId);
  const t = u.today;
  const max = Math.max(1, ...u.days.map((d) => d.questions));
  const stats: [string, string | number, string][] = [
    ["Questions today", t.questions, `${t.answered} answered`],
    ["Blocked attempts", t.blocked, "Asked for another company's data, or for internals"],
    ["Rate-limited", t.limited, "Refused with a retry time"],
    ["AI summaries", t.summaries, `${t.mcpCalls} calls came through MCP`],
  ];
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Usage</h1>
      <p className="mt-1 text-sm text-muted">Today, for this company, counted from its audit log.</p>
      <dl className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-6 border-y border-line py-6">
        {stats.map(([label, value, note]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 text-3xl font-semibold tracking-tight tabular">{value}</dd>
            <dd className="mt-1 text-xs text-faint">{note}</dd>
          </div>
        ))}
      </dl>
      <section className="mt-8">
        <h2 className="font-semibold">Cost</h2>
        <p className="mt-1 text-sm"><span className="text-2xl font-semibold tabular">$0.00</span> <span className="text-muted">today · free model tiers</span></p>
        <p className="mt-1 text-sm text-muted tabular">{t.inputTokens.toLocaleString("en-US")} tokens in, {t.outputTokens.toLocaleString("en-US")} out. Recorded answers use no tokens.</p>
      </section>
      <section className="mt-8">
        <h2 className="font-semibold">Questions, last 7 days</h2>
        <ol className="mt-4 grid grid-cols-7 gap-2 items-end h-36" aria-label="Questions per day">
          {u.days.map((d) => (
            <li key={d.day} className="flex flex-col items-center gap-1.5 h-full justify-end">
              <span className="text-xs tabular text-muted">{d.questions}</span>
              <span className="w-full max-w-10 rounded-t-[4px] bg-accent/80" style={{ height: `${Math.max(2, (d.questions / max) * 100)}%` }} aria-hidden />
              <span className="text-xs text-faint">{new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
