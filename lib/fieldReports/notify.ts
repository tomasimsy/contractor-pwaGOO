/**
 * Tells the server to send the "Report sent back" phone alert. Fire and
 * forget: called right after the send-back RPC succeeds. Never throws.
 * (Submit goes through fieldReportsApi.submit, which must not fail silently.)
 */
export function notifySentBack(estimateId: string, note: string): void {
  fetch("/api/field-reports/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ estimateId, event: "sent_back", note }),
  }).catch(() => {});
}
