/**
 * THE one "make sure this estimate has its invoice" rule (master spec
 * R6/R7), used by signing, by the customer approving a price on a
 * signed estimate, and by the manual "convert to invoice" button.
 *
 *   - An invoice that is void, cancelled or deleted does not count: a
 *     job whose only invoice was voided gets a new one.
 *   - Never a second live invoice for the same estimate.
 *   - Never a $0 invoice.
 *   - A new invoice is a DRAFT (issued today, due in 30 days): the
 *     office reviews it and sends it with one click.
 *   - The estimate moves to converted_to_invoice. One the customer has not
 *     signed is approved by this step (owner decision Dec 23 2026: staff
 *     create the invoice once the customer says yes). No signature is ever
 *     written, so it never reads as signed and can still be signed later.
 *   - Deleting or voiding that invoice takes the approval back
 *     (withdrawInvoiceApproval).
 *
 * Owner decision Dec 17 2026 (question 5): when the customer approves a
 * price on an estimate they signed with no price, the invoice is
 * created automatically and the office is notified.
 */
import { businessDateString } from "@/lib/businessDate";
import type { UUID } from "./types";
import { UNANSWERED_ESTIMATE_STATUSES, type Estimate, type EstimateService } from "./estimateService";
import type { Invoice, InvoiceService } from "./invoiceService";
import type { ProjectService } from "./projectService";
import { isTotalPendingApproval } from "./totalApproval";

export const AUTO_INVOICE_DUE_DAYS = 30;

export interface EnsureInvoiceDeps {
  estimateService: Pick<EstimateService, "getById" | "changeStatus" | "reopen">;
  invoiceService: Pick<InvoiceService, "listForProject" | "createFromEstimate">;
  /** Optional: moves the project toward in progress when this step approves the estimate. */
  projectService?: Pick<ProjectService, "getById" | "changeStatus">;
}

export type EnsureInvoiceResult =
  | { status: "exists"; invoice: Invoice }
  | { status: "created"; invoice: Invoice }
  | { status: "zero-total" }
  | { status: "not-found" };

/** Live invoices for an estimate: not deleted, not void, not cancelled. Oldest first. */
export function liveInvoicesForEstimate(invoices: Invoice[], estimateId: UUID): Invoice[] {
  return invoices
    .filter((inv) => inv.estimateId === estimateId && !inv.deletedAt && inv.lifecycleStatus !== "void" && inv.lifecycleStatus !== "cancelled")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type InvoiceGap = "rejected" | "zero-total" | "pending-total" | "ready";

/**
 * Why an estimate has no live invoice, or null when it has one. "ready" means
 * one can be created now, signed or not. A changed total on a signed estimate
 * waits for the customer; their approval creates the invoice
 * (totalApprovalWorkflow.ts).
 */
export function invoiceGap(estimate: Pick<Estimate, "id" | "status" | "total" | "signature">, invoices: Invoice[]): InvoiceGap | null {
  if (liveInvoicesForEstimate(invoices, estimate.id).length > 0) return null;
  if (estimate.status === "rejected") return "rejected";
  if (!(estimate.total > 0)) return "zero-total";
  return isTotalPendingApproval(estimate) ? "pending-total" : "ready";
}

/**
 * Best-effort nudge toward "in_progress" when an estimate gets approved —
 * a signed job is presumably about to start work, and requiring staff
 * to separately click through the Project page's own status controls
 * before "Mark Project Complete" ever becomes available was extra
 * friction for the common case. Reuses ProjectService.changeStatus/
 * ValidationService.validateProjectStatusTransition exactly as the
 * Project page's own status buttons do — no new transition rule, no
 * bypass of the existing draft->active->in_progress chain (PROJECT_
 * TRANSITIONS in validationService.ts), just walking it automatically
 * instead of requiring a click per hop.
 *
 * Deliberately does nothing (and never throws) once the project is
 * already at/past in_progress — on_hold is left alone too, since
 * putting a job on hold is itself a deliberate decision signing an
 * estimate must not silently override — and does nothing to a
 * completed/cancelled/archived project. This must never be able to
 * block or fail the signing action itself.
 */
export async function advanceProjectTowardInProgress(projectService: Pick<ProjectService, "getById" | "changeStatus">, projectId: string): Promise<void> {
  try {
    const project = await projectService.getById(projectId);
    if (!project) return;
    if (project.status === "draft") {
      const toActive = await projectService.changeStatus(projectId, "active");
      if (!toActive.valid) return;
    } else if (project.status !== "active") {
      return; // on_hold/in_progress/completed/cancelled/archived — leave as-is
    }
    await projectService.changeStatus(projectId, "in_progress");
  } catch {
    // Signing must succeed regardless of whether this side-effect did.
  }
}

export async function ensureInvoiceForEstimate(deps: EnsureInvoiceDeps, estimateId: UUID): Promise<EnsureInvoiceResult> {
  const estimate = await deps.estimateService.getById(estimateId);
  if (!estimate) return { status: "not-found" };

  const live = liveInvoicesForEstimate(await deps.invoiceService.listForProject(estimate.projectId), estimateId);
  if (live.length > 0) return { status: "exists", invoice: live[0] };
  if (!(estimate.total > 0)) return { status: "zero-total" };

  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + AUTO_INVOICE_DUE_DAYS);
  const invoice = await deps.invoiceService.createFromEstimate(estimateId, {
    issueDate: businessDateString(today),
    dueDate: businessDateString(due),
  });

  const approvesNow = UNANSWERED_ESTIMATE_STATUSES.includes(estimate.status);
  if (approvesNow || estimate.status === "approved") {
    try {
      if (approvesNow) {
        if (estimate.closedOutAt) await deps.estimateService.reopen(estimateId);
        await deps.estimateService.changeStatus(estimateId, "approved");
        if (deps.projectService) await advanceProjectTowardInProgress(deps.projectService, estimate.projectId);
      }
      await deps.estimateService.changeStatus(estimateId, "converted_to_invoice");
    } catch {
      // The invoice exists; only the status label failed. Not fatal: an
      // unanswered estimate with a live invoice still shows as Invoiced.
    }
  }
  return { status: "created", invoice };
}

/**
 * After an invoice is deleted or voided. When the invoice was the only
 * approval (no signature) and none is left, the estimate goes back to where
 * it was: Sent if the customer has it, else Draft. A signed estimate, or a
 * job already complete, is left alone.
 */
export async function withdrawInvoiceApproval(
  deps: {
    estimateService: Pick<EstimateService, "getById" | "changeStatus" | "factsFor">;
    invoiceService: Pick<InvoiceService, "listForProject">;
  },
  estimateId: UUID
): Promise<void> {
  const estimate = await deps.estimateService.getById(estimateId);
  if (!estimate || estimate.signature || estimate.jobCompletedAt || estimate.status !== "converted_to_invoice") return;
  if (liveInvoicesForEstimate(await deps.invoiceService.listForProject(estimate.projectId), estimateId).length > 0) return;
  const emailed = (await deps.estimateService.factsFor([estimateId])).get(estimateId)?.emailed;
  await deps.estimateService.changeStatus(estimateId, "draft");
  if (emailed) await deps.estimateService.changeStatus(estimateId, "sent");
}
