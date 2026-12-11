"use client";

/**
 * Shell for "OSR Estimates" (/field): a separate installable app for
 * active estimates (own manifest, see ./manifest.webmanifest). Same
 * login as the main app; proxy.ts guards these routes like any other.
 * New/edit screens are focused tasks, as in the main app: no tab bar or
 * sidebar; the form has its own sticky Save bar and back link.
 */
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/components/providers/AuthProvider";
import { FieldBottomNav, FieldSidebar } from "@/components/field/FieldNav";

export default function FieldLayout({ children }: { children: React.ReactNode }) {
  const { user, authResolving } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const formPage = pathname === "/field/new" || /^\/field\/estimates\/[^/]+\/edit$/.test(pathname);

  useEffect(() => {
    if (!authResolving && !user) router.replace("/login");
  }, [authResolving, user, router]);

  if (authResolving) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--doc-page)]">
        <div className="size-6 animate-spin rounded-full border-2 border-muted border-t-primary" />
      </div>
    );
  }
  if (!user) return null;

  if (formPage) {
    return <main className="min-h-screen bg-[var(--doc-page)] px-3 py-3 pb-6 sm:px-4 lg:px-4">{children}</main>;
  }

  return (
    <div className="flex min-h-screen bg-[var(--doc-page)] text-[var(--doc-ink)]">
      <FieldSidebar />
      <main className="min-w-0 flex-1 px-4 pb-[calc(88px+env(safe-area-inset-bottom))] pt-[max(18px,env(safe-area-inset-top))] lg:px-7 lg:pb-10 lg:pt-6">
        {children}
      </main>
      <FieldBottomNav />
    </div>
  );
}
