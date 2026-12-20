/**
 * Fire-and-forget "You're on a new job" alert to people just added to an
 * estimate (field agents by login, crew by employee record). The route
 * checks they are really on the estimate. No prices. Never throws.
 */
export function notifyAssigned(estimateId: string, who: { userIds?: string[]; employeeIds?: string[] }): void {
  fetch("/api/field-jobs/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ estimateId, userIds: who.userIds ?? [], employeeIds: who.employeeIds ?? [] }),
  }).catch(() => {});
}
