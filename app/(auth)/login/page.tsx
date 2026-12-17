"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { NAV_GROUPS } from "@/lib/navigation";
import { hasPermission, type Role } from "@/lib/services/permissions";

/** Where to land after signing in — always /dashboard used to be
 * fine when every real role could see it, but Dashboard is now
 * admin-only (and future restricted roles like field_lead have even
 * less), so a hardcoded redirect there would land them straight on
 * "Access Denied." Reuses the exact same permission check the sidebar
 * itself filters nav items with, so "can they see it in the sidebar"
 * and "can they land here after login" never disagree. */
async function resolveLandingPage(userId: string): Promise<string> {
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role as Role | undefined;
  if (!role) return "/dashboard";
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (item.roles && !item.roles.includes(role)) continue;
      if (!item.permission || hasPermission(role, item.permission.resource, item.permission.action)) {
        return item.href;
      }
    }
  }
  return "/dashboard";
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    setSubmitting(false);
    if (signInError) {
      setError(signInError.message);
      return;
    }
    // Send each role to its first page (an employee lands on Timesheets).
    const userId = signInData.user?.id;
    router.push(userId ? await resolveLandingPage(userId) : "/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-foreground">Sign in</h1>
        <p className="mt-1 text-sm text-muted-foreground">Access your contractor dashboard.</p>
      </div>

      {error && (
        <div className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="email" className="text-sm font-medium text-foreground">
          Email
        </label>
        <input
          id="email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="password" className="text-sm font-medium text-foreground">
          Password
        </label>
        <input
          id="password"
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
      >
        {submitting ? "Signing in…" : "Sign in"}
      </button>

      <p className="text-center text-sm text-muted-foreground">
        New here?{" "}
        <Link href="/signup" className="font-medium text-primary hover:underline">
          Create a company account
        </Link>
      </p>
    </form>
  );
}
