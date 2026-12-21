/**
 * Fire-and-forget phone alert for a field report event. Call right after
 * the submit / send-back RPC succeeds. Never throws.
 */
export function notifyFieldReport(estimateId: string, event: "submitted" | "sent_back", note?: string): void {
  fetch("/api/field-reports/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ estimateId, event, note }),
  }).catch(() => {});
}
