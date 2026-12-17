"use client";

/**
 * Agent commission profit preview and allocation.
 *
 * PURE DISPLAY — computes no money of its own. Every figure below comes
 * from FinancialEngine via `calculateAgentCommissionSplit`
 * (financialCalculations.ts), the same Layer 0 function ExpenseDialog
 * calls to decide what to actually persist. Previously this component
 * re-derived `remainingProfit`/`totalCommission`/`perAgentCommission`
 * inline while ExpenseDialog derived them AGAIN before submitting —
 * two copies of the same formula that could disagree.
 *
 * The commission base is CASH COLLECTED on this estimate, less sales tax
 * (EstimateFinancials.amountPaidExTax): owner decision Dec 17 2026,
 * commission = percent of cash collected, not price or profit. Job
 * profit is shown beside it so a commission that would put the job at a
 * loss is still flagged.
 */
import { AlertCircle, Trash2 } from "lucide-react";
import type { AgentCommissionSplit } from "@/lib/services/financialCalculations";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export function AgentCommissionPreview({
  cashCollected,
  jobProfit,
  split,
  selectedAgents,
  commissionPercent,
  onRemoveAgent,
}: {
  /** EstimateFinancials.amountPaidExTax — the commission base. */
  cashCollected: number;
  /** EstimateFinancials.netProfit — shown for context. */
  jobProfit: number;
  /** The one computed result, from FinancialEngine. */
  split: AgentCommissionSplit;
  selectedAgents: Array<{ id: string; label: string }>;
  commissionPercent: number | null;
  onRemoveAgent: (agentId: string) => void;
}) {
  const { remainingProfit, totalCommission, perAgentCommission, companyRemaining, exceedsRemainingProfit } = split;
  const isExceeded = exceedsRemainingProfit;

  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-xs font-medium text-foreground">Commission Preview</legend>

      {/* Revenue breakdown */}
      <div className="space-y-1 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Cash collected, less sales tax</span>
          <span className="font-medium text-foreground">{money(cashCollected)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Job profit before commission</span>
          <span className="font-medium text-foreground">{money(jobProfit)}</span>
        </div>
        <div className="border-t border-border pt-1">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Job profit after commission</span>
            <span className={`font-semibold ${remainingProfit >= 0 ? "text-success" : "text-danger"}`}>
              {money(remainingProfit)}
            </span>
          </div>
        </div>
      </div>

      {/* Commission split */}
      {commissionPercent !== null && selectedAgents.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs text-muted-foreground">
            {commissionPercent}% of cash collected ÷ {selectedAgents.length} agent{selectedAgents.length > 1 ? "s" : ""}
          </div>

          <div className="space-y-1">
            {selectedAgents.map((agent) => (
              <div key={agent.id} className="flex items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1.5">
                <div className="text-xs font-medium text-foreground">{agent.label}</div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-success">{money(perAgentCommission)}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveAgent(agent.id)}
                    aria-label={`Remove ${agent.label}`}
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-danger"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-border pt-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Total Commission</span>
              <span className={`text-xs font-semibold ${isExceeded ? "text-danger" : "text-foreground"}`}>
                {money(totalCommission)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Cash left after commission</span>
              <span className={`text-xs font-semibold ${companyRemaining >= 0 ? "text-foreground" : "text-danger"}`}>
                {money(companyRemaining)}
              </span>
            </div>
          </div>

          {isExceeded && (
            <div className="flex gap-2 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
              <AlertCircle className="size-4 shrink-0" />
              <span>Commission is more than the job&apos;s profit. The company loses money on this job.</span>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}
