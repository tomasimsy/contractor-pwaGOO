"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getRecoveryClient } from "@/lib/supabase/recoveryClient";

const INPUT =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";
const PRIMARY =
  "block w-full rounded-lg bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50";

export default function ResetPasswordPage() {
  const [stage, setStage] = useState<"checking" | "ready" | "expired" | "done">("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The emailed link carries a short-lived session. Without one this page can do nothing.
  useEffect(() => {
    let active = true;
    getRecoveryClient()
      .auth.getSession()
      .then(({ data }) => {
        if (active) setStage(data.session ? "ready" : "expired");
      })
      .catch(() => {
        if (active) setStage("expired");
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setSubmitting(true);
    const auth = getRecoveryClient().auth;
    const { error: updateError } = await auth.updateUser({ password });
    setSubmitting(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    await auth.signOut({ scope: "local" });
    setStage("done");
  }

  if (stage === "checking") return <p className="text-sm text-muted-foreground">Checking your link…</p>;

  if (stage === "expired") {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-semibold text-foreground">This link has expired</h1>
          <p className="mt-1 text-sm text-muted-foreground">Reset links work once and only for a short time. Ask for a new one.</p>
        </div>
        <Link href="/forgot-password" className={PRIMARY}>
          Send a new link
        </Link>
      </div>
    );
  }

  if (stage === "done") {
    return (
      <div className="space-y-4">
        <div role="status">
          <h1 className="text-lg font-semibold text-foreground">Password changed</h1>
          <p className="mt-1 text-sm text-muted-foreground">Sign in with your new password.</p>
        </div>
        <Link href="/login" className={PRIMARY}>
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-foreground">Set a new password</h1>
        <p className="mt-1 text-sm text-muted-foreground">At least 8 characters.</p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="password" className="text-sm font-medium text-foreground">
          New password
        </label>
        <input id="password" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="confirmPassword" className="text-sm font-medium text-foreground">
          Confirm new password
        </label>
        <input
          id="confirmPassword"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className={INPUT}
        />
      </div>

      <button type="submit" disabled={submitting} className={PRIMARY}>
        {submitting ? "Saving…" : "Save password"}
      </button>
    </form>
  );
}
