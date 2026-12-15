"use client";

/**
 * Customer portal: one-tap approval of a new total on an estimate the
 * customer already signed (lib/services/totalApproval.ts). Posts to
 * /api/portal/approve-total with the amount shown, so a total changed again
 * in the meantime is never approved by mistake.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export function TotalApprovalCard({
  token,
  newTotal,
  agreedTotal,
}: {
  token: string;
  newTotal: number;
  /** What the customer agreed to before, when known. */
  agreedTotal: number | null;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // router.refresh() resolves before the new page lands; without this the
  // button would show again for a moment after a successful tap.
  const [approved, setApproved] = useState(false);

  async function approve() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/portal/approve-total", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, total: newTotal }),
      });
      const result = await res.json();
      if (!result.ok) {
        setError(`${result.message ?? "This could not be approved."} Refreshing…`);
        setTimeout(() => router.refresh(), 1500);
        return;
      }
      setApproved(true);
      router.refresh();
    } catch {
      setError("Could not save your approval. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (approved) {
    return (
      <p className="text-[12px] font-medium text-emerald-700">New total {money(newTotal)} approved. Thank you.</p>
    );
  }

  return (
    <div className="text-left">
      <p className="text-[12.5px] font-semibold text-[#1f2429]">
        New total: {money(newTotal)}
      </p>
      <p className="mt-0.5 text-[11px] text-gray-600">
        {agreedTotal !== null ? `You approved ${money(agreedTotal)}. ` : ""}The price was updated after you signed. Please review the items and approve the new total.
      </p>
      {error && <p className="mt-1.5 rounded bg-red-50 px-2 py-1 text-[10.5px] text-red-700">{error}</p>}
      <button
        type="button"
        onClick={approve}
        disabled={saving}
        className="mt-2 inline-flex h-10 w-full items-center justify-center rounded-md bg-[#1f2429] px-4 text-[13px] font-semibold text-white hover:bg-black disabled:opacity-60"
      >
        {saving ? "Saving…" : `Approve ${money(newTotal)}`}
      </button>
    </div>
  );
}
