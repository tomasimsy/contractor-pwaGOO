"use client";

import { useState } from "react";
import Link from "next/link";
import { getRecoveryClient } from "@/lib/supabase/recoveryClient";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const address = email.trim();
    const { error: resetError } = await getRecoveryClient().auth.resetPasswordForEmail(address, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setSubmitting(false);
    if (resetError) {
      setError(resetError.message);
      return;
    }
    setSentTo(address);
  }

  if (sentTo) {
    return (
      <div className="space-y-4">
        <div role="status">
          <h1 className="text-lg font-semibold text-foreground">Check your email</h1>
          {/* Same words whether or not the account exists, so this page can't be used to find accounts. */}
          <p className="mt-1 text-sm text-muted-foreground">
            If an account uses <span className="break-words font-medium text-foreground">{sentTo}</span>, a link to set a new password is on its way. Check spam if
            it isn&apos;t there in a few minutes.
          </p>
        </div>
        <p className="text-center text-sm text-muted-foreground">
          <button type="button" onClick={() => setSentTo(null)} className="font-medium text-primary hover:underline">
            Use a different email
          </button>
        </p>
        <p className="text-center text-sm text-muted-foreground">
          <Link href="/login" className="tap-area font-medium text-primary hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-foreground">Forgot password</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter your email and we&apos;ll send a link to set a new one.</p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="email" className="text-sm font-medium text-foreground">
          Email
        </label>
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
      >
        {submitting ? "Sending…" : "Send link"}
      </button>

      <p className="text-center text-sm text-muted-foreground">
        <Link href="/login" className="tap-area font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
