"use client";

/** One short confirmation ("Link copied") that fades out on its own. Sits above the phone tab bar. */
import { useEffect, useState } from "react";

export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(() => setMessage(null), 2200);
    return () => window.clearTimeout(t);
  }, [message]);
  const toast = (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom))] z-50 flex justify-center transition-opacity duration-200 lg:bottom-8 ${message ? "opacity-100" : "opacity-0"}`}
    >
      {message && <span className="rounded-full bg-[var(--doc-ink)] px-4 py-2 text-[13px] font-medium text-[var(--doc-surface)] shadow-lg">{message}</span>}
    </div>
  );
  return { show: setMessage, toast };
}
