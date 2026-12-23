/**
 * Subtotal through total for one estimate, with what the customer last agreed
 * to and any approved change orders. Shared by the estimate page and the
 * quick-review drawer, so both always show the same figures.
 */
import { formatMoney } from "@/lib/format";
import { displayDate } from "@/lib/formatDate";
import { agreedTotal, approvedTotalsOf, isTotalPendingApproval } from "@/lib/services/totalApproval";
import { calculateDocumentTotal, calculateRevisedEstimateTotal, sumApprovedChangeOrderRevenue } from "@/lib/services/financialCalculations";
import type { ChangeOrder } from "@/lib/services/changeOrderService";
import type { Estimate } from "@/lib/services/estimateService";

export function EstimateTotals({ estimate, changeOrders }: { estimate: Estimate; changeOrders: ChangeOrder[] }) {
  const hasApprovedChangeOrders = changeOrders.some((c) => c.status === "approved");
  const approvedChangeOrderRevenue = sumApprovedChangeOrderRevenue(changeOrders);
  const revisedTotal = calculateRevisedEstimateTotal(estimate.total, changeOrders);
  const totalPending = isTotalPendingApproval(estimate);
  const agreed = agreedTotal(estimate);
  const approvals = approvedTotalsOf(estimate.signature);
  const lastApproval = approvals.length > 0 ? approvals[approvals.length - 1] : null;
  return (
        <div className="mt-3 ml-auto w-full max-w-[300px] space-y-1.5 text-[13px] tabular-nums">
          {(estimate.markup !== 0 || estimate.discount !== 0 || estimate.taxRate !== 0) && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Subtotal</span>
              <span>{formatMoney(estimate.subtotal)}</span>
            </div>
          )}
          {estimate.markup !== 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Profit</span>
              <span className="text-[var(--doc-ink)]">{formatMoney(estimate.markup)}</span>
            </div>
          )}
          {estimate.discount !== 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Discount</span>
              <span className="text-[var(--doc-ink)]">-{formatMoney(estimate.discount)}</span>
            </div>
          )}
          {estimate.taxRate !== 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Tax ({estimate.taxRate}%)</span>
              <span>{formatMoney(calculateDocumentTotal(estimate.subtotal, estimate.markup, estimate.discount, estimate.taxRate).tax)}</span>
            </div>
          )}
          <div className="flex justify-between bg-[var(--doc-ink)] px-2.5 py-2 font-semibold text-sm text-[var(--doc-surface)]">
            <span>Total</span>
            <span>{formatMoney(estimate.total)}</span>
          </div>
          {/* Signed estimates stay editable and keep their signature. A
              changed total waits for the customer's one-tap approval
              (totalApproval.ts); the invoice follows once they approve. */}
          {estimate.signature && totalPending && (
            <div className="flex justify-between border-l-2 border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-2 py-1 text-[var(--doc-notice-text)]" title="Send the customer their estimate link. They approve the new total with one tap; the invoice updates then.">
              <span>Awaiting customer approval</span>
              {agreed !== null && <span>was {formatMoney(agreed)}</span>}
            </div>
          )}
          {estimate.signature && !totalPending && estimate.signedSnapshot && Math.abs(estimate.signedSnapshot.total - estimate.total) >= 0.005 && (
            <div className="flex justify-between text-[var(--doc-muted)]" title="The customer signed this total. The estimate was edited after signing; the signature stays.">
              <span>
                Signed total{" "}
                <span className="text-[var(--doc-hint)]">
                  · {lastApproval && Math.abs(lastApproval.total - estimate.total) < 0.005
                    ? `new total approved ${displayDate(lastApproval.at)}`
                    : "edited since"}
                </span>
              </span>
              <span>{formatMoney(estimate.signedSnapshot.total)}</span>
            </div>
          )}
          {estimate.depositAmount > 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]  pt-1">
              <span>Requested deposit</span>
              <span className="text-[var(--doc-ink)]">{formatMoney(estimate.depositAmount)}</span>
            </div>
          )}
          {hasApprovedChangeOrders && (
            <>
              <div className="flex justify-between text-[var(--doc-ink)]  pt-1">
                <span>Approved change orders</span>
                <span className="text-[var(--doc-ink)]">{formatMoney(approvedChangeOrderRevenue)}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--doc-line)]  pt-2 font-bold text-[var(--doc-muted)]  text-sm">
                <span>Revised total</span>
                <span className="text-[var(--doc-ink)]">{formatMoney(revisedTotal)}</span>
              </div>
            </>
          )}
        </div>
  );
}
