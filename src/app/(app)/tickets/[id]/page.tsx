import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getTicket } from "@/core/summary/summary";
import { StatusPill } from "@/components/StatusPill";
import { SummaryCard } from "@/components/SummaryCard";
import { ticketId } from "@/lib/http";
import { pageSession } from "@/lib/page";

const KIND: Record<string, string> = { customer: "Customer", dispatcher: "Office", technician: "Technician", system: "System" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageSession();
  const id = ticketId((await params).id);
  const found = id === null ? null : await getTicket(s.tenantId, id);
  if (!found) notFound();
  const { ticket: t, messages } = found;
  return (
    <>
      <Link href="/tickets" className="inline-flex items-center gap-1 text-sm text-muted hover:text-text -ml-1"><ChevronLeft size={16} aria-hidden />Tickets</Link>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="font-display text-[1.75rem] leading-tight font-bold">{t.subject}</h1>
        <span className="text-faint tabular">#{t.id}</span>
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div className="flex gap-2"><dt className="text-faint">Status</dt><dd><StatusPill status={t.status} /></dd></div>
        <div className="flex gap-2"><dt className="text-faint">Customer</dt><dd>{t.customer}</dd></div>
        <div className="flex gap-2"><dt className="text-faint">Technician</dt><dd>{t.technician ?? "Unassigned"}</dd></div>
        <div className="flex gap-2"><dt className="text-faint">Priority</dt><dd className="capitalize">{t.priority}</dd></div>
        <div className="flex gap-2"><dt className="text-faint">Messages</dt><dd className="tabular">{messages.length}</dd></div>
      </dl>

      <div className="mt-8 grid lg:grid-cols-[1fr_380px] gap-8 items-start">
        <ol className="space-y-5 order-2 lg:order-1">
          {messages.map((m, i) => (
            <li key={i} className={m.kind === "system" ? "text-sm text-faint pl-1" : ""}>
              {m.kind === "system" ? <span>{m.body} · {when(m.at)}</span> : (
                <div className={`rounded-panel px-4 py-3 ${m.kind === "customer" ? "bg-surface border border-line" : "bg-surface-2"}`}>
                  <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium">{m.author}</span>
                    <span className="text-faint">{KIND[m.kind]}</span>
                    <span className="ml-auto text-xs text-faint tabular">{when(m.at)}</span>
                  </div>
                  <p className="mt-1.5 text-[0.9375rem] leading-relaxed whitespace-pre-line">{m.body}</p>
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="order-1 lg:order-2 lg:sticky lg:top-20">
          <SummaryCard ticketId={t.id} status={t.status} version={t.version} />
        </div>
      </div>
    </>
  );
}
