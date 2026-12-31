"use client";

/** "View receipt" for one expense, or "Add receipt" when it has none. */
import { useState } from "react";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { attachReceipt } from "@/lib/attachReceipt";
import { compressImageForUpload } from "@/lib/imageResize";
import { receiptLink, storedReceiptUrl } from "@/lib/receiptLink";
import type { Expense } from "@/lib/services";
import type { ExpenseReceipt } from "@/lib/services/expenseReceiptService";

export function ExpenseReceiptLink({
  expense,
  receipts,
  canAdd,
  onAdded,
  linkClassName = "text-primary",
}: {
  expense: Expense;
  /** This expense's receipts; undefined until they have been looked up. */
  receipts: ExpenseReceipt[] | undefined;
  canAdd: boolean;
  onAdded: (receipt: ExpenseReceipt) => void;
  /** Link colour, to match the page it sits on. */
  linkClassName?: string;
}) {
  const { expenseReceiptService } = useServices();
  const { profile } = useAuth();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linkClass = `tap-area text-xs font-medium underline-offset-2 hover:underline ${linkClassName}`;

  const url = storedReceiptUrl(expense, receipts);
  if (url) {
    return (
      <a href={receiptLink(url)} target="_blank" rel="noreferrer" className={linkClass}>
        View receipt
      </a>
    );
  }
  // Not looked up yet (or the lookup failed): don't claim there is none.
  if (!receipts) return null;
  if (!canAdd) return <span className="text-xs text-muted-foreground">No receipt</span>;

  async function add(picked: File) {
    setSending(true);
    setError(null);
    try {
      const file = picked.type.startsWith("image/") ? await compressImageForUpload(picked) : picked;
      onAdded(await attachReceipt(expenseReceiptService, { file, expenseId: expense.id, companyId: expense.companyId, uploadedBy: profile?.userId ?? null }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The receipt was not added.");
    } finally {
      setSending(false);
    }
  }

  return (
    <span className="inline-flex flex-col">
      <label className={`${linkClass} cursor-pointer rounded-sm focus-within:ring-2 focus-within:ring-ring/40 ${sending ? "pointer-events-none opacity-60" : ""}`}>
        {sending ? "Adding…" : "Add receipt"}
        <input
          type="file"
          accept="image/*,application/pdf"
          aria-label={`Add a receipt to ${expense.description || expense.vendor || "this expense"}`}
          disabled={sending}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void add(file);
          }}
        />
      </label>
      {error && <span role="alert" className="max-w-52 whitespace-normal text-xs text-danger">{error}</span>}
    </span>
  );
}
