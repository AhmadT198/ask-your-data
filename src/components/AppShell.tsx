"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageSquareText } from "lucide-react";
import { useCallback, useState } from "react";
import { ScopeStrip } from "./Badges";
import { AskPanel } from "./AskPanel";

type Props = { company: string; suggestions: string[]; customLeft: number | null; children: React.ReactNode };

const NAV = [{ href: "/tickets", label: "Tickets" }, { href: "/admin/usage", label: "Admin" }];

export function AppShell({ company, suggestions, customLeft, children }: Props) {
  const path = usePathname();
  const [askOpen, setAskOpen] = useState(false);
  const close = useCallback(() => setAskOpen(false), []);

  return (
    <>
      <header className="sticky top-0 z-30 bg-[color-mix(in_srgb,var(--bg)_85%,transparent)] backdrop-blur-xl">
        <div className="border-b border-line">
          <nav className="max-w-6xl mx-auto px-4 sm:px-6 min-h-14 py-2 sm:py-0 flex flex-wrap items-center gap-x-3 gap-y-2 sm:gap-6">
            <Link href="/tickets" className="font-semibold tracking-tight whitespace-nowrap">Ask Your Data</Link>
            <ul className="flex gap-1 text-sm">
              {NAV.map((l) => {
                const active = path.startsWith(l.href.split("/").slice(0, 2).join("/"));
                return (
                  <li key={l.href}>
                    <Link href={l.href} aria-current={active ? "page" : undefined}
                      className={`px-3 py-1.5 rounded-control transition-colors ${active ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{l.label}</Link>
                  </li>
                );
              })}
            </ul>
            <button className="btn btn-primary !py-1.5 ml-auto" onClick={() => setAskOpen(true)}>
              <MessageSquareText size={16} aria-hidden />Ask
            </button>
          </nav>
        </div>
        <ScopeStrip company={company} />
      </header>
      <main id="main" className="max-w-6xl mx-auto px-4 sm:px-6 py-8">{children}</main>
      <AskPanel open={askOpen} onClose={close} company={company} suggestions={suggestions} customLeft={customLeft} />
    </>
  );
}
