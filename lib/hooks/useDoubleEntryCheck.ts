"use client";

/** Asks before a cost that looks already recorded is saved a second time.
 *
 *   const { ask, dialog } = useConfirmDialog();
 *   const okToSave = useDoubleEntryCheck(ask);
 *   if (!(await okToSave(companyId, entry))) return;
 */
import { useCallback } from "react";
import { useServices } from "@/components/providers/ServicesProvider";
import type { ConfirmOptions } from "@/components/ui/useConfirmDialog";
import { displayDate } from "@/lib/formatDate";
import { formatMoney } from "@/lib/format";
import type { EarlierEntry, EntryToCheck } from "@/lib/services/doubleEntry";

export function earlierEntryText(e: EarlierEntry): string {
  const where = e.estimateNumber ? `on ${e.estimateNumber}` : e.projectId ? "on this project, with no estimate" : "with no job";
  return `${formatMoney(e.amount)}${e.name ? ` for ${e.name}` : ""} is already recorded ${where}, dated ${displayDate(e.date)}.`;
}

export function useDoubleEntryCheck(ask: (options: ConfirmOptions) => Promise<string | null>) {
  const { expenseService } = useServices();
  return useCallback(
    async (companyId: string, entry: EntryToCheck): Promise<boolean> => {
      // A failed lookup never stops a cost from being saved.
      const earlier = await expenseService.findEarlierEntries(companyId, entry).catch(() => []);
      if (earlier.length === 0) return true;
      const more = earlier.length > 1 ? ` So ${earlier.length === 2 ? "is 1 other" : `are ${earlier.length - 1} others`} like it.` : "";
      const answer = await ask({
        title: "Already recorded?",
        message: `${earlierEntryText(earlier[0])}${more} Save this one only if it is a separate cost.`,
        confirmLabel: "Save anyway",
      });
      return answer !== null;
    },
    [ask, expenseService]
  );
}
