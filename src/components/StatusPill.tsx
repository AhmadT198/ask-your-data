import { LABEL, type Status } from "@/core/summary/status";

const DOT: Record<Status, string> = {
  new: "bg-accent", scheduled: "bg-accent", in_progress: "bg-warn", waiting_parts: "bg-faint",
  waiting_customer: "bg-faint", completed: "bg-good", cancelled: "bg-line",
};
export function StatusPill({ status }: { status: Status }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[0.8125rem] whitespace-nowrap">
      <span className={`w-1.5 h-1.5 rounded-full ${DOT[status]}`} aria-hidden />{LABEL[status]}
    </span>
  );
}
