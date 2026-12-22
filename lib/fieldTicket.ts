/** Field ticket types (estimates.field_ticket_type). Empty = no field visit type set. */
export type FieldTicketType = "service" | "field_bid" | "inspection";

export const FIELD_TICKET_TYPES: Array<{ value: FieldTicketType; label: string; short: string; hint: string }> = [
  { value: "service", label: "Service", short: "SERVICE", hint: "Leak or scope work. The agent records what was found and what was corrected." },
  { value: "field_bid", label: "Field bid", short: "FIELD BID", hint: "No repairs. The agent records defects and the recommended repair; the office prices the estimate." },
  { value: "inspection", label: "Inspection", short: "INSPECTION", hint: "Customer report. Charging for it? Add one Inspection fee line to this estimate so it invoices normally." },
];

export function ticketTypeOf(v: unknown): FieldTicketType | null {
  return v === "service" || v === "field_bid" || v === "inspection" ? v : null;
}

export function ticketShort(v: unknown): string | null {
  return FIELD_TICKET_TYPES.find((t) => t.value === v)?.short ?? null;
}

/** What the second box on a defect is called, per type. */
export function defectActionLabel(v: unknown): string {
  return v === "service" ? "Corrected" : "Recommended repair";
}

export const DEFAULT_INSPECTION_DISCLAIMER =
  "This report reflects a visual inspection of accessible areas on the date shown. It is not a warranty or guarantee of the roof's condition, and hidden or inaccessible damage may not be noted.";

/** Heading of the customer report for each ticket type (office report page and the field agent's preview). */
export const REPORT_TITLE: Record<FieldTicketType, string> = { service: "Service report", field_bid: "Field bid", inspection: "Inspection report" };
