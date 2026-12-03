"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [["/admin/usage", "Usage"], ["/admin/audit", "Audit log"], ["/admin/limits", "Limits"], ["/admin/mcp", "Connect via MCP"]];
export function AdminNav() {
  const path = usePathname();
  return (
    <nav aria-label="Admin">
      <ul className="flex md:flex-col gap-1 overflow-x-auto [scrollbar-width:none] text-sm">
        {LINKS.map(([href, label]) => (
          <li key={href}>
            <Link href={href!} aria-current={path === href ? "page" : undefined}
              className={`block px-3 py-2 rounded-control whitespace-nowrap transition-colors ${path === href ? "bg-surface-2 text-text" : "text-muted hover:text-text"}`}>{label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
