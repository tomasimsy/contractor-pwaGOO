"use client";

import { roleLabel } from "@/lib/roleLabel";
import { useState } from "react";
import { ChevronDown, LogOut, Settings as SettingsIcon, Smartphone, Tags } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/providers/AuthProvider";
import { usePermission } from "@/lib/hooks/usePermission";

export function UserMenu() {
  const { user, profile, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  // The Estimates app is the estimate pages: no use to a role that can't open them.
  const canViewEstimates = usePermission("estimate", "view");
  const canViewSettings = usePermission("company_settings", "view");

  const name = profile?.fullName?.trim() || null;
  const initial = (name ?? user?.email ?? "?").charAt(0).toUpperCase();

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-muted"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
          {initial}
        </span>
        <span className="hidden text-left text-xs sm:block">
          <span className="block font-medium text-foreground">{name ?? user?.email}</span>
          {profile?.role && <span className="block text-muted-foreground capitalize">{roleLabel(profile.role)}</span>}
        </span>
        <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-50 mt-1.5 w-56 rounded-xl border border-border bg-popover p-1 shadow-lg">
            <div className="border-b border-border px-3 pb-2 pt-1.5 text-xs">
              <span className="block truncate font-semibold text-popover-foreground">{name ?? user?.email}</span>
              {name && user?.email && <span className="block truncate text-muted-foreground">{user.email}</span>}
              {profile?.role && <span className="block text-muted-foreground sm:hidden">{roleLabel(profile.role)}</span>}
            </div>
            {canViewSettings && (
              <Link
                href="/settings"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-popover-foreground hover:bg-muted"
              >
                <SettingsIcon className="size-3.5" aria-hidden="true" />
                Settings
              </Link>
            )}
            {profile?.role === "field_lead" && (
              <Link
                href="/today/catalog"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-popover-foreground hover:bg-muted"
              >
                <Tags className="size-3.5" aria-hidden="true" />
                Catalog prices
              </Link>
            )}
            {canViewEstimates && (
              <Link
                href="/field"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-popover-foreground hover:bg-muted"
              >
                <Smartphone className="size-3.5" aria-hidden="true" />
                Get the Estimates app
              </Link>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={signOut}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-danger hover:bg-danger/10"
            >
              <LogOut className="size-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </>
      )}
    </div>
  );
}
