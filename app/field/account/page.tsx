"use client";

/** OSR Estimates: who is signed in, a way back to the full app, sign out. */
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";
import { PILL_OUTLINE, SURFACE } from "@/components/field/fieldUi";

export default function FieldAccountPage() {
  const { user, profile, signOut } = useAuth();
  const router = useRouter();
  const name = profile?.fullName;

  return (
    <div className="mx-auto max-w-[560px] text-[var(--doc-ink)] lg:mx-0">
      <h1 className="mb-3.5 text-[30px] font-bold leading-tight tracking-[-0.02em] lg:text-[26px]">Account</h1>
      <div className={`${SURFACE} mb-3 px-3.5`}>
        {name && (
          <div className="flex justify-between gap-4 border-b border-[var(--doc-line)] py-2.5 text-sm">
            <span className="text-[var(--doc-muted)]">Name</span>
            <span className="font-medium">{name}</span>
          </div>
        )}
        <div className="flex justify-between gap-4 py-2.5 text-sm">
          <span className="text-[var(--doc-muted)]">Signed in as</span>
          <span className="truncate font-medium">{user?.email}</span>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        {/* A plain link: /dashboard is outside this app's scope, so an installed
            OSR Estimates opens it in the browser or the full OSR Pros app. */}
        <a href="/dashboard" className={`${PILL_OUTLINE} flex-1 py-3 text-sm`}>Open full OSR Pros app</a>
        <button
          type="button"
          onClick={async () => { await signOut(); router.replace("/login"); }}
          className={`${PILL_OUTLINE} flex-1 py-3 text-sm`}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
