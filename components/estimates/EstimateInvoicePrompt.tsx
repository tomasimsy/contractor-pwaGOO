"use client";

/**
 * Where an estimate's invoice should be, but isn't: says why, and offers
 * "Create invoice" when there is something to bill. Used by the full estimate
 * page and the quick-review drawer.
 *
 * Creates through ensureInvoiceForEstimate, the rule signing uses: a draft,
 * due in 30 days, never a second live invoice for one estimate. It also
 * approves an estimate the customer has not signed.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useServices } from "@/components/providers/ServicesProvider";
import { usePermission } from "@/lib/hooks/usePermission";
import { formatMoney } from "@/lib/format";
import { ensureInvoiceForEstimate, invoiceGap, type InvoiceGap } from "@/lib/services/ensureEstimateInvoice";
import type { Estimate } from "@/lib/services/estimateService";
import type { Invoice } from "@/lib/services/invoiceService";

const TEXT: Record<Exclude<InvoiceGap, "ready">, string> = {
  rejected: "No invoice. The customer rejected this estimate.",
  "zero-total": "No invoice yet. This estimate totals $0, so there is nothing to bill.",
  "pending-total": "No invoice yet. It is created when the customer approves the new total.",
};

/** Lets a "Create invoice" button elsewhere on the page run this one. */
export interface EstimateInvoicePromptRef {
  create: () => void;
}

export const EstimateInvoicePrompt = forwardRef<EstimateInvoicePromptRef, {
  estimate: Estimate;
  /** This estimate's invoices. Render this only once they have loaded. */
  invoices: Invoice[];
  /** `existed`: someone else had already made it, so nothing was created. */
  onCreated: (invoice: Invoice, existed: boolean) => void;
}>(function EstimateInvoicePrompt({ estimate, invoices, onCreated }, ref) {
  const { estimateService, invoiceService, projectService } = useServices();
  const canCreate = usePermission("invoice", "create");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; text: string } | null>(null);

  // The button is gone once it has worked, so keyboard focus moves to the result.
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (done) doneRef.current?.focus({ preventScroll: true });
  }, [done]);

  async function create() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await ensureInvoiceForEstimate({ estimateService, invoiceService, projectService }, estimate.id);
      if (result.status === "zero-total") return setError(TEXT["zero-total"]);
      if (result.status === "not-found") return setError("Estimate not found. It may have been deleted.");
      const { id, invoiceNumber, total } = result.invoice;
      const existed = result.status === "exists";
      setDone({
        id,
        text: existed ? `This estimate already has invoice ${invoiceNumber}.` : `Draft invoice ${invoiceNumber} created for ${formatMoney(total)}.`,
      });
      onCreated(result.invoice, existed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The invoice could not be created.");
    } finally {
      setBusy(false);
    }
  }

  useImperativeHandle(ref, () => ({ create: () => void create() }));

  if (done) {
    // "Draft created" stops being true once it is sent.
    const now = invoices.find((inv) => inv.id === done.id);
    if (now && now.lifecycleStatus !== "draft") return null;
    return (
      <p ref={doneRef} tabIndex={-1} role="status" className="mb-3 text-[13px] font-medium text-success outline-none">
        {done.text}
      </p>
    );
  }

  const gap = invoiceGap(estimate, invoices);
  if (!gap) return null;
  if (gap !== "ready") {
    // A void invoice is still listed below; only explain an empty list.
    return invoices.length === 0 ? <p className="text-[13px] text-[var(--doc-muted)]">{TEXT[gap]}</p> : null;
  }
  return (
    <div className={invoices.length > 0 ? "mb-3" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-[13px] text-[var(--doc-muted)]">{invoices.length > 0 ? "No active invoice." : estimate.signature ? "Signed, but no invoice yet." : "Did the customer say yes? Creating the invoice approves the estimate, no signature needed."}</p>
        {canCreate && (
          <Button variant="primary" onClick={create} disabled={busy} className="max-lg:h-11 max-sm:w-full">
            {busy ? "Creating…" : "Create invoice"}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">{error}</p>}
    </div>
  );
});
