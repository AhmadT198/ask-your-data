"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MessageSquareText } from "lucide-react";
import { useCallback, useState, useTransition } from "react";
import { ScopeStrip } from "./Badges";
import { AskPanel } from "./AskPanel";
import { useToast } from "./Toast";

type Props = { company: string; other: string; slot: "a" | "b"; role: "admin" | "member"; suggestions: string[]; children: React.ReactNode };

export function AppShell({ company, other, slot, role, suggestions, children }: Props) {
  const path = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [askOpen, setAskOpen] = useState(false);
  const [pending, start] = useTransition();
  const close = useCallback(() => setAskOpen(false), []);

  async function sw(change: { slot?: "a" | "b"; role?: "admin" | "member" }) {
    const r = await fetch("/api/demo/switch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) });
    if (!r.ok) { toast({ title: "Couldn't switch", detail: (await r.json().catch(() => null))?.message, tone: "warn" }); return; }
    start(() => {
      if (change.role === "member" && path.startsWith("/admin")) router.push("/tickets");
      else if (change.slot && path.startsWith("/tickets/")) router.push("/tickets"); // that ticket belongs to the other company
      router.refresh();
    });
    toast({ title: change.slot ? `Now viewing ${change.slot === slot ? company : other}` : `Now acting as ${change.role === "admin" ? "an admin" : "a dispatcher"}`, tone: "neutral" });
  }

  const nav = [{ href: "/tickets", label: "Tickets" }, ...(role === "admin" ? [{ href: "/admin/usage", label: "Admin" }] : [])];
  return (
    <>
      <header className="sticky top-0 z-30 bg-[color-mix(in_srgb,var(--bg)_85%,transparent)] backdrop-blur-xl">
        <div className="border-b border-line">
          <nav className="max-w-6xl mx-auto px-4 sm:px-6 min-h-14 py-2 sm:py-0 flex flex-wrap items-center gap-x-3 gap-y-2 sm:gap-6">
            <Link href="/tickets" className="font-semibold tracking-tight whitespace-nowrap">FieldDesk</Link>
            <ul className="flex gap-1 text-sm">
              {nav.map((l) => {
                const active = path.startsWith(l.href.split("/").slice(0, 2).join("/"));
                return (
                  <li key={l.href}>
                    <Link href={l.href} aria-current={active ? "page" : undefined}
                      className={`px-3 py-1.5 rounded-control transition-colors ${active ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{l.label}</Link>
                  </li>
                );
              })}
            </ul>
            <button className="btn btn-primary !py-1.5 ml-auto sm:order-last" onClick={() => setAskOpen(true)}>
              <MessageSquareText size={16} aria-hidden />Ask
            </button>
            {/* On phones the switches get their own row, so nothing is pushed off-screen */}
            <div className="flex items-center gap-2 max-sm:w-full sm:ml-auto">
              <label className="sr-only" htmlFor="company">Company</label>
              <select id="company" className="field !w-auto !py-1.5 text-sm max-sm:flex-1 max-sm:min-w-0" value={slot} disabled={pending}
                onChange={(e) => sw({ slot: e.target.value as "a" | "b" })}>
                <option value={slot}>{company}</option>
                <option value={slot === "a" ? "b" : "a"}>{other}</option>
              </select>
              <label className="sr-only" htmlFor="role">Role</label>
              <select id="role" className="field !w-auto !py-1.5 text-sm" value={role} disabled={pending}
                onChange={(e) => sw({ role: e.target.value as "admin" | "member" })}>
                <option value="admin">Admin</option>
                <option value="member">Dispatcher</option>
              </select>
            </div>
          </nav>
        </div>
        <ScopeStrip company={company} />
      </header>
      <main id="main" className="max-w-6xl mx-auto px-4 sm:px-6 py-8">{children}</main>
      <AskPanel open={askOpen} onClose={close} company={company} suggestions={suggestions} />
    </>
  );
}
