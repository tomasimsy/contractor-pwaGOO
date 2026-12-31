"use client";

/**
 * Add or edit an expense from a field job: amount, what it was for, a
 * receipt photo and who paid. Saved straight to the estimate's expenses
 * (counts right away). Same bottom-sheet look as the Estimates app's
 * SendSheet.
 *
 * A receipt photo is read with the same in-browser scanner the office
 * expense form uses (lib/receiptOcr.ts): the total and the store name
 * fill the amount and description when those are still empty. Nothing
 * the person typed is overwritten.
 *
 * Pass `expense` to edit one of the person's own expenses.
 */

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { EXPENSE_CATEGORIES, parseAmount, type ExpenseCategory, type FieldExpense } from "@/lib/fieldJob";
import { scanReceipt, type ReceiptScanProgress } from "@/lib/receiptOcr";
import { compressImageForUpload } from "@/lib/imageResize";
import { businessDateString } from "@/lib/businessDate";
import { displayDate } from "@/lib/formatDate";
import { looksLikeSameEntry } from "@/lib/services/doubleEntry";

export interface ExpenseSheetInput {
  amount: number;
  /** Null when editing and the stored category is not one of the field choices (kept as is). */
  category: ExpenseCategory | null;
  description: string;
  /** Null when editing and who paid was not changed. */
  paidBy: "company" | "me" | null;
  receipt: File | null;
  removeReceipt: boolean;
}

const CATEGORY_KEYS = EXPENSE_CATEGORIES.map((c) => c.key) as readonly string[];

function isImageUrl(url: string): boolean {
  return /\.(jpe?g|png|gif|webp|heic|heif)(\?|$)/i.test(url);
}

export function AddExpenseSheet({
  open,
  jobName,
  expense,
  recorded,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  jobName: string;
  /** The expense being edited; leave out to add a new one. */
  expense?: FieldExpense | null;
  /** Expenses already on this job, to spot one entered twice. */
  recorded: FieldExpense[];
  onClose: () => void;
  onSave: (input: ExpenseSheetInput) => Promise<void>;
  /** Shown only when editing. */
  onDelete?: () => Promise<void>;
}) {
  const editing = !!expense;
  const [amountText, setAmountText] = useState("");
  const [category, setCategory] = useState<ExpenseCategory | null>("materials");
  const [description, setDescription] = useState("");
  const [paidBy, setPaidBy] = useState<"company" | "me">("company");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [storedReceipt, setStoredReceipt] = useState<string | null>(null);
  const [scanning, setScanning] = useState<Parameters<ReceiptScanProgress>[0] | null>(null);
  const [filledFromScan, setFilledFromScan] = useState(false);
  const [looksLikeReturn, setLooksLikeReturn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The earlier expense this one looks like, once Save has been tapped. */
  const [earlier, setEarlier] = useState<FieldExpense | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scanToken = useRef(0);
  // Latest typed values, read by a scan that finishes a few seconds later.
  const typed = useRef({ amountText: "", description: "" });
  useEffect(() => {
    typed.current = { amountText, description };
  }, [amountText, description]);

  const initialPaidBy: "company" | "me" = expense && expense.paidBy !== "company" ? "me" : "company";

  useEffect(() => {
    if (!open) return;
    scanToken.current++;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAmountText(expense ? expense.amount.toFixed(2) : "");
    setCategory(expense ? (CATEGORY_KEYS.includes(expense.category ?? "") ? (expense.category as ExpenseCategory) : null) : "materials");
    setDescription(expense?.description ?? "");
    setPaidBy(expense && expense.paidBy !== "company" ? "me" : "company");
    setReceipt(null);
    setStoredReceipt(expense?.receiptUrl ?? null);
    setScanning(null);
    setFilledFromScan(false);
    setLooksLikeReturn(false);
    setError(null);
    setSaving(false);
    setConfirmDelete(false);
    setEarlier(null);
    if (fileRef.current) fileRef.current.value = "";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, expense]);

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
  const onThisJob = { projectId: null, estimateId: null };
  const match =
    editing || amount === null
      ? null
      : recorded.find((x) =>
          looksLikeSameEntry(
            { amount: x.amount, date: businessDateString(new Date(x.createdAt)), name: x.description, ...onThisJob },
            { amount, date: businessDateString(), name: description, ...onThisJob }
          )
        ) ?? null;
  // Changing the amount or description clears a warning that no longer applies.
  const warned = !!match && earlier?.id === match.id;

  async function pickReceipt(raw: File) {
    const token = ++scanToken.current;
    setError(null);
    setFilledFromScan(false);
    setLooksLikeReturn(false);
    if (!raw.type.startsWith("image/")) {
      setReceipt(raw); // PDF: stored as is, not scanned
      return;
    }
    setReceipt(null); // a replaced photo must not be saved while the new one is prepared
    setScanning({ phase: "preparing", progress: 0 });
    const file = await compressImageForUpload(raw);
    if (scanToken.current !== token) return;
    setReceipt(file);
    try {
      const result = await scanReceipt(file, (info) => {
        if (scanToken.current === token) setScanning(info);
      });
      if (scanToken.current !== token) return;
      let filled = false;
      if (result.guessedAmount && parseAmount(typed.current.amountText) === null) {
        setAmountText(result.guessedAmount.toFixed(2));
        filled = true;
      }
      if (result.guessedVendor && !typed.current.description.trim()) {
        setDescription(result.guessedVendor);
        filled = true;
      }
      setFilledFromScan(filled);
      setLooksLikeReturn(result.isReturn);
    } finally {
      if (scanToken.current === token) setScanning(null);
    }
  }

  function removeReceipt() {
    scanToken.current++;
    setReceipt(null);
    setStoredReceipt(null);
    setScanning(null);
    setFilledFromScan(false);
    setLooksLikeReturn(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function save() {
    if (amount === null) {
      setError("Enter the amount, like 86.40.");
      return;
    }
    if (match && !warned) {
      setError(null);
      setEarlier(match);
      return;
    }
    // Saving with what is in the boxes: a scan still running must not change them.
    scanToken.current++;
    setScanning(null);
    setSaving(true);
    setError(null);
    try {
      await onSave({
        amount,
        category,
        description: description.trim(),
        paidBy: editing && paidBy === initialPaidBy ? null : paidBy,
        receipt,
        removeReceipt: editing && !receipt && !storedReceipt && !!expense?.receiptUrl,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The expense was not saved.");
      setSaving(false);
    }
  }

  async function remove() {
    if (!onDelete) return;
    setSaving(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The expense was not deleted.");
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  // The photo is being made smaller, on the phone itself. Reading it never blocks Save.
  const preparing = !!scanning && !receipt;
  const hasReceipt = !!receipt || !!storedReceipt;
  const thumb = preview ?? (storedReceipt && !receipt && isImageUrl(storedReceipt) ? storedReceipt : null);
  let receiptTitle = "Scan receipt";
  let receiptHint = "Take a photo or pick one. Fills in the total.";
  if (scanning) {
    receiptTitle = "Reading receipt…";
    receiptHint = scanning.phase === "recognizing" ? `${Math.round(scanning.progress * 100)}%` : "Preparing photo";
  } else if (receipt) {
    receiptTitle = "Receipt added";
    receiptHint = looksLikeReturn ? "Looks like a return, so the amount was not filled in." : filledFromScan ? "Filled in from it. Check before saving." : receipt.name;
  } else if (storedReceipt) {
    receiptTitle = "Receipt on file";
    receiptHint = "Tap to replace it";
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={editing ? "Edit expense" : "Add expense"}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[rgba(15,20,25,0.45)]" />
      <div className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-[20px] bg-[var(--doc-surface)] px-[18px] pb-[calc(24px+env(safe-area-inset-bottom))] pt-2.5 text-[var(--doc-ink)] sm:max-w-[460px] sm:rounded-[16px] sm:pb-5 sm:pt-5">
        <div className="mx-auto mb-3.5 h-1 w-10 rounded bg-[var(--doc-line)] sm:hidden" />
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-bold">{editing ? "Edit expense" : "Add expense"}</h2>
          <button type="button" onClick={onClose} className="text-sm font-medium text-[var(--doc-muted)] hover:text-[var(--doc-ink)]">
            Close
          </button>
        </div>
        <p className="mb-3 mt-0.5 text-[13px] text-[var(--doc-muted)]">
          {jobName} · {editing ? "changes count on this job right away" : "counts on this job right away"}
        </p>

        <label className="mb-3 flex items-baseline gap-1 border-b-2 border-[var(--doc-ink)] pb-1">
          <span className="text-[28px] font-bold text-[var(--doc-muted)]">$</span>
          <input
            inputMode="decimal"
            autoFocus={!editing}
            value={amountText}
            onChange={(e) => {
              setAmountText(e.target.value);
              setFilledFromScan(false);
            }}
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

        <div className={`mb-3 flex items-center gap-1 rounded-[10px] border p-2.5 ${hasReceipt || scanning ? "border-[var(--doc-line)]" : "border-dashed border-[var(--doc-line)]"}`}>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={!!scanning}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--doc-tint)] text-[11px] text-[var(--doc-hint)]">
              {scanning ? (
                <Loader2 className="size-5 animate-spin" aria-hidden />
              ) : thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumb} alt="" className="size-full object-cover" />
              ) : hasReceipt ? (
                "PDF"
              ) : (
                <Camera className="size-5" aria-hidden />
              )}
            </span>
            <span className="min-w-0 text-[14px] font-semibold">
              {receiptTitle}
              <small className={`block ${looksLikeReturn ? "" : "truncate"} text-[12px] font-normal text-[var(--doc-muted)]`} aria-live="polite">
                {receiptHint}
              </small>
            </span>
          </button>
          {(hasReceipt || scanning) && (
            <button
              type="button"
              onClick={removeReceipt}
              className="min-h-10 shrink-0 px-2 text-[13px] font-medium text-[var(--doc-muted)] hover:text-[var(--doc-ink)]"
            >
              Remove
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pickReceipt(f);
          }}
        />

        <input
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            setFilledFromScan(false);
          }}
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
        {warned && !error && (
          <p role="alert" className="mb-2 text-[13px] text-[var(--doc-danger)]">
            Already recorded? {match.amount.toLocaleString("en-US", { style: "currency", currency: "USD" })}
            {match.description ? ` for ${match.description}` : ""} was added to this job on {displayDate(match.createdAt)}. Save only if this is a separate cost.
          </p>
        )}

        <button
          type="button"
          onClick={save}
          disabled={saving || preparing}
          className="min-h-12 w-full rounded-[12px] bg-[var(--doc-accent)] text-[15px] font-semibold text-white disabled:opacity-60"
        >
          {saving ? "Saving…" : preparing ? "Preparing photo…" : editing ? "Save changes" : warned ? "Save anyway" : "Save expense"}
        </button>

        {editing && onDelete && (
          <div className="mt-2 flex min-h-11 items-center justify-center gap-4 text-[14px]">
            {confirmDelete ? (
              <>
                <span className="text-[var(--doc-muted)]">Delete this expense?</span>
                <button type="button" onClick={remove} disabled={saving} className="min-h-10 px-1 font-semibold text-[var(--doc-danger)] disabled:opacity-60">
                  Delete
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} disabled={saving} className="min-h-10 px-1 font-medium text-[var(--doc-muted)]">
                  Keep
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={saving} className="min-h-10 px-2 font-medium text-[var(--doc-danger)]">
                Delete expense
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
