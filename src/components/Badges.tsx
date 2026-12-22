import { Eye, Lock } from "lucide-react";
import { AS_OF } from "@/core/demo";

const date = new Date(`${AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The trust signals, at the top of every page: read-only, the query shown. */
export function ScopeStrip({ children }: { children?: React.ReactNode }) {
  return (
    <div className="glass glass-strong glass-bar">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 min-h-10 py-1.5 sm:py-0 flex flex-wrap items-center gap-x-3 sm:gap-x-5 gap-y-0.5 text-[0.8125rem] text-muted whitespace-nowrap">
        <span className="inline-flex items-center gap-1.5"><Lock size={14} aria-hidden />Read-only questions</span>
        <span className="inline-flex items-center gap-1.5"><Eye size={14} aria-hidden />Every query shown</span>
        <span className="lg:ml-auto text-faint">Demo data as of {date}<span className="max-sm:hidden"> · your private copy</span></span>
        {children}
      </div>
    </div>
  );
}

export function Chip({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "shield" | "accent" | "warn" }) {
  const c = { neutral: "text-muted border-line", shield: "text-shield border-shield/30 bg-shield-soft", accent: "text-accent-text border-accent/30 bg-accent-soft", warn: "text-warn border-warn/30" }[tone];
  return <span className={`chip ${c}`}>{children}</span>;
}
