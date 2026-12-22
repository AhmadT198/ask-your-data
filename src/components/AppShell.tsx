"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AskProvider } from "./AskProvider";
import { ScopeStrip } from "./Badges";
import { Braid } from "./braid/Braid";
import { MotionToggle } from "./braid/motion-setting";

const NAV = [{ href: "/ask", label: "Ask" }, { href: "/tickets", label: "Tickets" }, { href: "/admin/usage", label: "Admin" }];

export function AppShell({ customLeft, children }: { customLeft: number | null; children: React.ReactNode }) {
  const path = usePathname();
  const asking = path === "/ask"; // the other pages are for reading tables, so the background holds still there
  return (
    <AskProvider customLeft={customLeft}>
      <Braid hold={!asking} />
      <header className="sticky top-0 z-30 glass glass-strong glass-bar">
        <nav className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3 sm:gap-8" aria-label="Main">
          <Link href="/ask" className="font-display text-[1.0625rem] sm:text-[1.375rem] font-bold whitespace-nowrap">Ask Your Data</Link>
          <ul className="flex gap-0.5 sm:gap-1 max-sm:ml-auto">
            {NAV.map((l) => {
              const active = path.startsWith(l.href.split("/").slice(0, 2).join("/"));
              return (
                <li key={l.href}>
                  <Link href={l.href} aria-current={active ? "page" : undefined}
                    className={`block px-2 sm:px-3.5 py-1.5 rounded-control transition-colors ${active ? "bg-ink-fill text-on-ink font-semibold" : "hover:bg-surface"}`}>{l.label}</Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
      <ScopeStrip>{asking && <MotionToggle short />}</ScopeStrip>
      <main id="main" className={`max-w-6xl mx-auto px-3 sm:px-6 ${asking ? "pt-5" : "py-5 sm:py-7"}`}>
        {asking ? children : <div className="glass sheet rounded-card px-4 py-6 sm:p-8">{children}</div>}
      </main>
    </AskProvider>
  );
}
