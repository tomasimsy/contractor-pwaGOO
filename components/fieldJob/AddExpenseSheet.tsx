"use client";

/**
 * Add expense from a field job: amount, what it was for, a receipt photo
 * and who paid. Saved straight to the estimate's expenses (counts right
 * away). Same bottom-sheet look as the Estimates app's SendSheet.
 */

import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { EXPENSE_CATEGORIES, parseAmount, type ExpenseCategory } from "@/lib/fieldJob";

export function AddExpenseSheet({
  open,
  jobName,
  onClose,
  onSave,
}: {
  open: boolean;
  jobName: string;
  onClose: () => void;
  onSave: (input: { amount: number; category: ExpenseCategory; description: string; paidBy: "company" | "me"; receipt: File | null }) => Promise<void>;
}) {
  const [amountText, setAmountText] = useState("");
  const [category, setCategory] = useState<ExpenseCategory>("materials");
  const [description, setDescription] = useState("");
  const [paidBy, setPaidBy] = useState<"company" | "me">("company");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAmountText("");
    setCategory("materials");
    setDescription("");
    setPaidBy("company");
    setReceipt(null);
    setError(null);
    setSaving(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!receipt || !receipt.type.startsWith("image/")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(receipt);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [receipt]);

  if (!open) return null;
  const amount = parseAmount(amountText);

  async function save() {
    if (amount === null) {
      setError("Enter the amount, like 86.40.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({ amount, category, description: description.trim(), paidBy, receipt });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The expense was not saved.");
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Add expense">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[rgba(15,20,25,0.45)]" />
      <div className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-[20px] bg-[var(--doc-surface)] px-[18px] pb-[calc(24px+env(safe-area-inset-bottom))] pt-2.5 text-[var(--doc-ink)] sm:max-w-[460px] sm:rounded-[16px] sm:pb-5 sm:pt-5">
        <div className="mx-auto mb-3.5 h-1 w-10 rounded bg-[var(--doc-line)] sm:hidden" />
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-bold">Add expense</h2>
          <button type="button" onClick={onClose} className="text-sm font-medium text-[var(--doc-muted)] hover:text-[var(--doc-ink)]">
            Close
          </button>
        </div>
        <p className="mb-3 mt-0.5 text-[13px] text-[var(--doc-muted)]">{jobName} · counts on this job right away</p>

        <label className="mb-3 flex items-baseline gap-1 border-b-2 border-[var(--doc-ink)] pb-1">
          <span className="text-[28px] font-bold text-[var(--doc-muted)]">$</span>
          <input
            inputMode="decimal"
            autoFocus
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            placeholder="0.00"
            aria-label="Amount"
            className="w-full bg-transparent text-[32px] font-bold tabular-nums outline-none placeholder:text-[var(--doc-hint)]"
          />
        </label>

        <div className="mb-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="What it was for">
          {EXPENSE_CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={category === c.key}
              onClick={() => setCategory(c.key)}
              className={`min-h-10 rounded-[10px] border px-3 text-[14px] ${category === c.key ? "border-[var(--doc-ink)] bg-[var(--doc-ink)] font-semibold text-[var(--doc-page)]" : "border-[var(--doc-line)] text-[var(--doc-label)]"}`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="mb-3 flex w-full items-center gap-3 rounded-[10px] border border-dashed border-[var(--doc-line)] p-2.5 text-left"
        >
          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--doc-tint)] text-[11px] text-[var(--doc-hint)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preview ? <img src={preview} alt="" className="size-full object-cover" /> : receipt ? "PDF" : <Camera className="size-5" aria-hidden />}
          </span>
          <span className="min-w-0 text-[14px] font-semibold">
            {receipt ? "Receipt added" : "Receipt photo"}
            <small className="block truncate text-[12px] font-normal text-[var(--doc-muted)]">{receipt ? receipt.name : "Take a photo or pick one"}</small>
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          capture="environment"
          className="hidden"
          onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
        />

        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What was it? e.g. Plywood, 5 sheets"
          aria-label="Description"
          className="mb-3 min-h-11 w-full rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-[14px] focus:border-[var(--doc-accent-strong)] focus:outline-none"
        />

        <div className="mb-3 flex items-center justify-between gap-3 text-[14px]">
          <span className="text-[var(--doc-muted)]">Paid by</span>
          <div className="flex rounded-[10px] bg-[var(--doc-page)] p-[3px]" role="radiogroup" aria-label="Paid by">
            {([["company", "Company"], ["me", "Me (pay me back)"]] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={paidBy === key}
                onClick={() => setPaidBy(key)}
                className={`min-h-9 rounded-lg px-3 text-[13.5px] ${paidBy === key ? "bg-[var(--doc-surface)] font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[var(--doc-muted)]"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && <p role="alert" className="mb-2 text-[13px] text-[var(--doc-danger)]">{error}</p>}

        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="min-h-12 w-full rounded-[12px] bg-[var(--doc-accent)] text-[15px] font-semibold text-white disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save expense"}
        </button>
      </div>
    </div>
  );
}
