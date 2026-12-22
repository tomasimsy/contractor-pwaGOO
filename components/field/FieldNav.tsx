"use client";

/**
 * Navigation for the "OSR Estimates" app (/field): a bottom tab bar on
 * phones, a slim sidebar from lg up. Only this app's own pages.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ListChecks, Plus, Search, User } from "lucide-react";
import type { ComponentType } from "react";

type Item = { href: string; label: string; deskLabel: string; icon: ComponentType<{ className?: string }>; match: (p: string) => boolean };

const ITEMS: Item[] = [
  { href: "/field", label: "Active", deskLabel: "Active", icon: ListChecks, match: (p) => p === "/field" || /^\/field\/estimates\//.test(p) },
  { href: "/field/new", label: "New", deskLabel: "New estimate", icon: Plus, match: (p) => p === "/field/new" },
  { href: "/field/search", label: "Search", deskLabel: "Search", icon: Search, match: (p) => p === "/field/search" },
  { href: "/field/account", label: "Account", deskLabel: "Account", icon: User, match: (p) => p === "/field/account" },
];

export function FieldBottomNav() {
  const pathname = usePathname() ?? "";
  return (
    <nav
      aria-label="OSR Estimates"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--doc-line)] bg-[var(--doc-surface)] pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="grid grid-cols-4">
        {ITEMS.map(({ href, label, icon: Icon, match }) => {
          const on = match(pathname);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={on ? "page" : undefined}
                className={`flex h-16 flex-col items-center justify-center gap-1 text-[11px] ${on ? "font-semibold text-[var(--doc-accent-strong)]" : "text-[var(--doc-hint)]"}`}
              >
                <Icon className="size-[22px]" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function FieldSidebar() {
  const pathname = usePathname() ?? "";
  const main = ITEMS.slice(0, 3);
  const account = ITEMS[3];
  return (
    <aside className="sticky top-0 hidden h-screen w-[200px] shrink-0 flex-col border-r border-[var(--doc-line)] bg-[var(--doc-surface)] px-3.5 py-5 lg:flex">
      <div className="mb-6 px-1 text-[15px] font-bold text-[var(--doc-ink)]">OSR Estimates</div>
      <nav aria-label="OSR Estimates" className="flex flex-col gap-0.5 text-sm">
        {main.map(({ href, deskLabel, match }) => {
          const on = match(pathname);
          return (
            <Link
              key={href}
              href={href}
              aria-current={on ? "page" : undefined}
              className={`rounded-md px-2.5 py-[7px] ${on ? "bg-[var(--doc-accent-tint)] font-semibold text-[var(--doc-accent-strong)]" : "text-[var(--doc-label)] hover:bg-[var(--doc-tint)]"}`}
            >
              {deskLabel}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto flex flex-col gap-0.5 text-[13px]">
        <Link
          href={account.href}
          className={`rounded-md px-2.5 py-[7px] ${account.match(pathname) ? "bg-[var(--doc-accent-tint)] font-semibold text-[var(--doc-accent-strong)]" : "text-[var(--doc-muted)] hover:bg-[var(--doc-tint)]"}`}
        >
          Account
        </Link>
      </div>
    </aside>
  );
}
