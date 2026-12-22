"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/admin", label: "Practices" },
  { href: "/admin/storage", label: "Storage & ingestion" },
  { href: "/admin/requests", label: "Edit requests" },
  { href: "/admin/knowledge", label: "Knowledge base" },
  { href: "/admin/knowledge/search", label: "Test retrieval" },
  { href: "/admin/settings", label: "Prices & notices" },
  { href: "/admin/integrations", label: "Automations & keys" },
];

export function AdminNav({ alerts }: { alerts: Record<string, number> }) {
  const path = usePathname();
  const active = (h: string) => (h === "/admin" ? path === "/admin" || path.startsWith("/admin/practices") : path === h || (h !== "/admin/knowledge" && path.startsWith(h + "/")) || (h === "/admin/knowledge" && path === h));
  return (
    <nav aria-label="Console" className="flex gap-1 overflow-x-auto text-[13px] lg:flex-col lg:gap-0.5">
      {NAV.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          aria-current={active(n.href) ? "page" : undefined}
          className={`flex shrink-0 items-center justify-between gap-3 rounded-lg px-3 py-2 ${active(n.href) ? "bg-parchment font-semibold text-ink" : "text-slate hover:bg-parchment/60 hover:text-ink"}`}
        >
          {n.label}
          {alerts[n.href] ? <span className="rounded-full bg-bad px-1.5 text-[10px] font-semibold tabular-nums text-surface">{alerts[n.href]}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
