import type { ExpenseReceipt, ExpenseReceiptService } from "@/lib/services/expenseReceiptService";
import type { UUID } from "@/lib/services/types";

/** Sends a receipt file (photos already through compressImageForUpload) for an expense that is already saved, then records it.
 * Throws a readable message when it did not work; the expense is not touched. */
export async function attachReceipt(
  service: ExpenseReceiptService,
  input: { file: File; expenseId: UUID; companyId: UUID; uploadedBy: UUID | null; date?: string | null; amount?: number | null; vendor?: string | null }
): Promise<ExpenseReceipt> {
  const formData = new FormData();
  formData.append("file", input.file);
  formData.append("expenseId", input.expenseId);

  let res: Response;
  try {
    // Bounded, so a dropped mobile connection shows as a failure.
    res = await fetch("/api/expense-receipts/upload", { method: "POST", body: formData, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new Error(err instanceof Error && err.name === "TimeoutError" ? "The upload timed out. Check your connection." : "The upload didn't go through. Check your connection.");
  }
  // A request over the size limit is refused before our code runs, as plain text rather than JSON.
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (res.status === 413) throw new Error("That file is too large.");
  if (!res.ok || !body?.url) throw new Error(body?.error || `Upload rejected (HTTP ${res.status}).`);

  return service.create({
    expenseId: input.expenseId,
    companyId: input.companyId,
    receiptFileUrl: body.url,
    receiptDate: input.date ?? null,
    receiptAmount: input.amount ?? null,
    receiptVendor: input.vendor ?? null,
    uploadedBy: input.uploadedBy,
  });
}
