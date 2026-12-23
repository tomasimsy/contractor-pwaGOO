/**
 * THE canonical estimate-signing workflow — the single implementation
 * of "what happens when an estimate gets signed / loses its signature."
 *
 * ============================================================
 * WHY THIS FILE EXISTS
 * ============================================================
 * Two very different callers need this exact same sequence of steps:
 *   1. Staff, signing on a customer's behalf from EstimateDetail —
 *      authenticated browser session, normal RLS.
 *   2. An anonymous customer, signing via their portal link — no
 *      session at all, reaches this workflow only through
 *      app/api/portal/sign/route.ts (a server-only route using a
 *      service-role client after doing its own token check).
 *
 * Both entry points call the SAME two functions below. Neither entry
 * point contains any of its own business logic — signEstimate/
 * unsignEstimate is the only place "what does signing mean" is
 * decided, so the two paths cannot drift into different behavior.
 *
 * ============================================================
 * WHAT THIS FILE DOES *NOT* DO
 * ============================================================
 * - No new financial calculations. Every number involved (invoice
 *   subtotal/tax/total, payment totals) is produced by
 *   InvoiceService/PaymentService calling financialCalculations.ts
 *   exactly as they already do for every other caller.
 * - No direct table writes. Every step is an existing Layer 2 service
 *   method (recordSignature, changeStatus, createFromEstimate,
 *   softDelete, getSummaryForInvoice) — this file only decides WHICH
 *   of those to call and in what order.
 * - No duplicate "which invoice belongs to this estimate" logic beyond
 *   the one filter (`invoice.estimateId === estimateId`) also used by
 *   FinancialEngine.getEstimateFinancials, for the same reason: no
 *   InvoiceService.listForEstimate exists, so both callers apply the
 *   same one-line filter to invoiceService.listForProject() rather
 *   than each inventing their own.
 *
 * ============================================================
 * PATTERN FOR FUTURE PORTAL ACTIONS
 * ============================================================
 * Any future action the anonymous portal needs to trigger (e.g.
 * "customer requests a change," "customer disputes an invoice") should
 * follow this exact shape:
 *   1. Write the workflow ONCE here (or a sibling file), composed only
 *      of existing Layer 2 service methods — never raw table writes,
 *      never SQL business logic, never a second copy of a calculation.
 *   2. Staff call it via useServices() + this module, same as any other
 *      service.
 *   3. The portal calls it through a NEW, narrowly-scoped API route
 *      that (a) validates the portal token itself, exactly as
 *      app/api/portal/sign/route.ts does, (b) constructs services via
 *      lib/services/server.ts using a service-role client, and
 *      (c) calls the SAME workflow function from step 1 — never a
 *      second implementation.
 * The service-role key must never be used anywhere except inside such
 * a route, after its own token check has already run.
 */
import type { EstimateService, Estimate } from "./estimateService";
import type { InvoiceService, Invoice } from "./invoiceService";
import type { PaymentService } from "./paymentService";
import type { ProjectService } from "./projectService";
import { syncInvoiceWithEstimate } from "./estimateInvoiceSync";
import { ensureInvoiceForEstimate, liveInvoicesForEstimate } from "./ensureEstimateInvoice";
export interface EstimateWorkflowResult {
  ok: boolean;
  message?: string;
  estimate?: Estimate;
}

export interface EstimateWorkflowDeps {
  estimateService: EstimateService;
  invoiceService: InvoiceService;
  paymentService: PaymentService;
  projectService: ProjectService;
}

/**
 * Best-effort nudge toward "in_progress" when an estimate gets signed —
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
async function advanceProjectTowardInProgress(projectService: ProjectService, projectId: string): Promise<void> {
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


async function findActiveInvoicesForEstimate(
  deps: EstimateWorkflowDeps,
  estimate: Estimate
): Promise<Invoice[]> {
  // Same filter FinancialEngine.getEstimateFinancials uses — no
  // InvoiceService.listForEstimate exists, so both callers apply this
  // one-line filter to listForProject() rather than each inventing
  // their own "which invoices belong to this estimate" logic.
  // Void/cancelled/deleted invoices are not "active" (R7): voiding the
  // only invoice lets a re-sign make a new one, and un-signing leaves a
  // void invoice alone.
  const projectInvoices = await deps.invoiceService.listForProject(estimate.projectId);
  return liveInvoicesForEstimate(projectInvoices, estimate.id);
}

/**
 * Runs when a valid customer signature is recorded (staff-entered or
 * portal-signed — identical either way).
 *
 * 1. Persists the signature (EstimateService.recordSignature — the
 *    ONLY writer of that column, unchanged).
 * 2. Promotes status to "approved" if it's still in a pre-approval
 *    state (draft/sent/viewed) — a no-op if already approved/rejected/
 *    converted, so re-signing never regresses an estimate's status.
 * 3. If no active invoice exists yet for this estimate, generates one
 *    via InvoiceService.createFromEstimate (the existing, only
 *    implementation of estimate -> invoice conversion) and advances
 *    status to "converted_to_invoice".
 * 4. If staff already made the invoice before signing, it is brought in
 *    line with the signed total and kept; status advances the same way.
 */
export async function signEstimate(
  deps: EstimateWorkflowDeps,
  estimateId: string,
  signature: NonNullable<Estimate["signature"]>
): Promise<EstimateWorkflowResult> {
  const { estimateService, invoiceService, projectService } = deps;

  const before = await estimateService.getById(estimateId);
  if (!before) return { ok: false, message: "Estimate not found." };

  // The signature is the only step that has to succeed. Once it is saved it
  // is never rolled back, and anything that fails after it is reported as a
  // follow-up message with ok:true, so the customer is not told their
  // signature failed when it was saved.
  let estimate = await estimateService.recordSignature(estimateId, signature);

  // A signature on a closed-out estimate means the customer came back:
  // put it back in the Active list. Best-effort, like every step after
  // the signature itself.
  if (estimate.closedOutAt) {
    try {
      estimate = await estimateService.reopen(estimateId);
    } catch (err) {
      console.error(`Signed estimate ${estimateId} could not be reopened from close-out:`, err);
    }
  }

  if (estimate.status === "draft" || estimate.status === "sent" || estimate.status === "viewed") {
    try {
      const result = await estimateService.changeStatus(estimateId, "approved");
      if (result.valid && result.estimate) {
        estimate = result.estimate;
      } else {
        return {
          ok: true,
          estimate,
          message: `Signed, but the estimate could not be marked approved: ${result.issues?.[0]?.message ?? "unknown issue"}. Open the estimate to fix it.`,
        };
      }
    } catch (err) {
      return {
        ok: true,
        estimate,
        message: `Signed, but the estimate could not be marked approved: ${err instanceof Error ? err.message : "unknown error"}. Open the estimate to fix it.`,
      };
    }
  }

  // The project nudge and the invoice lookup don't depend on each other, so
  // run them together rather than one after the other.
  let activeInvoices: Invoice[];
  try {
    [, activeInvoices] = await Promise.all([
      advanceProjectTowardInProgress(projectService, estimate.projectId),
      findActiveInvoicesForEstimate(deps, estimate),
    ]);
  } catch (err) {
    return {
      ok: true,
      estimate,
      message: `Signed and approved, but the invoice status could not be checked: ${
        err instanceof Error ? err.message : "unknown error"
      }. Open the estimate to check whether an invoice exists.`,
    };
  }
  if (activeInvoices.length === 0 && !(estimate.total > 0)) {
    // Nothing to bill: createFromEstimate refuses $0 estimates, so say so
    // plainly instead of reporting a failed invoice.
    return {
      ok: true,
      estimate,
      message: "Signed and approved. This estimate totals $0, so no invoice was created. Add a price, then create the invoice.",
    };
  }
  if (activeInvoices.length === 0) {
    try {
      // THE one ensure-invoice rule (ensureEstimateInvoice.ts): creates
      // the draft invoice and moves the estimate to converted_to_invoice.
      await ensureInvoiceForEstimate({ estimateService, invoiceService }, estimateId);
      const refreshed = await estimateService.getById(estimateId);
      if (refreshed) estimate = refreshed;
    } catch (err) {
      // The signature and approval above ALREADY succeeded and are not
      // rolled back — losing a customer's real signature over an
      // unrelated data problem would be worse than leaving it
      // approved-but-not-yet-invoiced.
      return {
        ok: true,
        estimate,
        message: `Signed and approved, but the invoice could not be generated automatically: ${
          err instanceof Error ? err.message : "unknown error"
        }. Fix the issue, then check the estimate's invoice.`,
      };
    }
  } else if (estimate.status === "approved") {
    try {
      const synced = await syncInvoiceWithEstimate(deps, estimateId);
      const moved = await estimateService.changeStatus(estimateId, "converted_to_invoice");
      if (moved.valid && moved.estimate) estimate = moved.estimate;
      if (!synced.ok) throw new Error(synced.message);
    } catch (err) {
      return {
        ok: true,
        estimate,
        message: `Signed and approved, but the existing invoice could not be checked: ${
          err instanceof Error ? err.message : "unknown error"
        }. Open the invoice to check its total.`,
      };
    }
  }

  return { ok: true, estimate };
}

/**
 * Runs when a signature is removed (un-signing). Preserves accounting
 * integrity by refusing to touch anything once real money has moved:
 *
 * - If any active invoice for this estimate has a payment recorded,
 *   the whole action is blocked — nothing is written, including the
 *   signature itself — and the caller must void/refund the payment(s)
 *   through the normal invoice/payment workflow first.
 * - Otherwise, any active (zero-payment) auto-generated invoice is
 *   archived via InvoiceService.softDelete (a real, reasoned soft
 *   delete — not a silent status flip), the signature is cleared, and
 *   status reverts to "draft".
 */
export async function unsignEstimate(
  deps: EstimateWorkflowDeps,
  estimateId: string
): Promise<EstimateWorkflowResult> {
  const { estimateService, invoiceService, paymentService } = deps;

  const estimate = await estimateService.getById(estimateId);
  if (!estimate) return { ok: false, message: "Estimate not found." };

  const activeInvoices = await findActiveInvoicesForEstimate(deps, estimate);
  // Payments on a voided invoice still count as money received, so the
  // payment check covers every non-deleted invoice of the estimate.
  const paymentCheckInvoices = (await invoiceService.listForProject(estimate.projectId)).filter(
    (inv) => inv.estimateId === estimate.id && !inv.deletedAt
  );

  // Batched — one query for every active invoice's payments rather
  // than two round-trips each. Same figures; this only decides whether
  // ANY payment exists.
  const paymentSummaries = Object.values(
    await paymentService.getSummariesForInvoices(paymentCheckInvoices.map((inv) => ({ id: inv.id, total: inv.total })))
  );
  const hasAnyPayment = paymentSummaries.some((s) => s.totalPaid > 0);

  if (hasAnyPayment) {
    return {
      ok: false,
      message:
        "Cannot remove or replace this signature: a payment has already been recorded against this estimate's invoice. Void or refund the payment(s) first, then try again.",
    };
  }

  for (const inv of activeInvoices) {
    await invoiceService.softDelete(
      inv.id,
      "Auto-archived: customer signature removed before any payment was recorded."
    );
  }

  let updated = await estimateService.recordSignature(estimateId, null);

  if (updated.status === "approved" || updated.status === "converted_to_invoice") {
    const result = await estimateService.changeStatus(estimateId, "draft");
    if (result.valid && result.estimate) {
      updated = result.estimate;
    }
  }

  return { ok: true, estimate: updated };
}

/**
 * Replaces a signature: removes the old one, then signs with the new one, so
 * both keep their own rules. A recorded payment refuses the whole thing and
 * leaves the old signature in place; an unpaid invoice is archived and a new
 * one is made from the estimate as it is now.
 */
export async function resignEstimate(
  deps: EstimateWorkflowDeps,
  estimateId: string,
  signature: NonNullable<Estimate["signature"]>
): Promise<EstimateWorkflowResult> {
  const removed = await unsignEstimate(deps, estimateId);
  if (!removed.ok) return removed;
  try {
    return await signEstimate(deps, estimateId, signature);
  } catch (err) {
    return {
      ok: false,
      estimate: removed.estimate,
      message: `The old signature was removed, but the new one was not saved: ${
        err instanceof Error ? err.message : "unknown error"
      } Sign the estimate again.`,
    };
  }
}

export function createEstimateWorkflow(deps: EstimateWorkflowDeps) {
  return {
    signEstimate: (estimateId: string, signature: NonNullable<Estimate["signature"]>) =>
      signEstimate(deps, estimateId, signature),
    resignEstimate: (estimateId: string, signature: NonNullable<Estimate["signature"]>) =>
      resignEstimate(deps, estimateId, signature),
    unsignEstimate: (estimateId: string) => unsignEstimate(deps, estimateId),
  };
}

export type EstimateWorkflow = ReturnType<typeof createEstimateWorkflow>;

/**
 * The customer has been given the estimate: emailed by us, or texted or handed
 * over and marked by staff. A draft becomes "sent". Reopen comes first because
 * sending again is new activity: it brings an Inactive estimate back.
 */
export async function markEstimateSent(
  estimateService: Pick<EstimateService, "reopen" | "changeStatus">,
  estimateId: string
): Promise<Estimate> {
  const estimate = await estimateService.reopen(estimateId);
  if (estimate.status !== "draft") return estimate;
  const result = await estimateService.changeStatus(estimateId, "sent");
  if (!result.estimate) throw new Error(result.issues[0]?.message ?? "The estimate could not be marked as sent.");
  return result.estimate;
}
