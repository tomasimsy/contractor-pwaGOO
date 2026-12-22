import type { ComplianceSummary } from "@/lib/services/subcontractorDocumentService";

/** "General liability expired Oct 1, 2026 · Missing: W-9, Signed agreement", or "All on file". */
export function complianceIssueLine(summary: ComplianceSummary) {
  if (summary.issues.length === 0) return "All on file";
  const dated = summary.issues
    .filter((i) => i.state !== "missing")
    .map((i) => `${i.label} ${i.detail.charAt(0).toLowerCase() + i.detail.slice(1)}`);
  const missing = summary.issues.filter((i) => i.state === "missing").map((i) => i.label);
  return [...dated, ...(missing.length ? [`Missing: ${missing.join(", ")}`] : [])].join(" · ");
}
