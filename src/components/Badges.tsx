import { Eye, Lock, ShieldCheck } from "lucide-react";
import { AS_OF } from "@/core/demo";

const date = new Date(`${AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The trust signals, always on screen: whose data, read-only, the query shown. */
export function ScopeStrip({ company }: { company: string }) {
  return (
    <div className="border-b border-line bg-surface">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 min-h-9 py-2 sm:py-0 flex flex-wrap items-center gap-x-5 gap-y-1 text-[0.8125rem] text-muted whitespace-nowrap">
        <span className="inline-flex items-center gap-1.5 text-shield font-medium"><ShieldCheck size={15} aria-hidden />{company} only</span>
        <span className="inline-flex items-center gap-1.5"><Lock size={14} aria-hidden />Read-only questions</span>
        <span className="inline-flex items-center gap-1.5"><Eye size={14} aria-hidden />Every query shown</span>
        <span className="sm:ml-auto text-faint">Demo data as of {date} · your private copy</span>
      </div>
    </div>
  );
}

export function Chip({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "shield" | "accent" | "warn" }) {
  const c = { neutral: "text-muted border-line", shield: "text-shield border-shield/30 bg-shield-soft", accent: "text-accent-text border-accent/30 bg-accent-soft", warn: "text-warn border-warn/30" }[tone];
  return <span className={`chip ${c}`}>{children}</span>;
}
