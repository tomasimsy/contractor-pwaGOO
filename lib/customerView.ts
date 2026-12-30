/**
 * What a customer page or PDF shows when data is missing. One set of rules
 * for the portal, the PDFs and the invoice page: a blank field leaves no gap,
 * no dash and no note meant for the office.
 */
import { DEFAULT_COMPANY_SETTINGS, type CompanySettings } from "@/lib/company";
import { REPORT_AREA } from "@/lib/fieldReports/defectAreas";

const BLANKABLE = ["company_name", "company_address", "company_phone", "company_email"] as const;

/** Company details with the "Add your phone number" style reminders blanked. */
export function customerCompany(company: CompanySettings): CompanySettings {
  const out = { ...company };
  for (const k of BLANKABLE) if (out[k] === DEFAULT_COMPANY_SETTINGS[k]) out[k] = "";
  return out;
}

/** "a · b" from the parts that have text. */
export function joinFilled(parts: Array<string | null | undefined>, separator = " · "): string {
  return parts.map((p) => p?.trim()).filter(Boolean).join(separator);
}

/** A group heading for customers. The heading Submit uses is an office label, so those lines show without one. */
export function customerGroupName(name: string | null | undefined): string | null {
  return name && name !== REPORT_AREA ? name : null;
}

/** A line that is only text (a defect or the scope from the field report): shown without quantity or $0.00. */
export function isNoteLine(line: { category?: string | null; description?: string | null; unit_price?: number | null }): boolean {
  if (line.unit_price) return false;
  // The invoice page's data has no category.
  return line.category === "other" || (!line.category && !!line.description?.trim());
}

/** True when two addresses differ by more than commas, spaces or capitals. */
export function isOtherAddress(address: string | null | undefined, than: string | null | undefined): boolean {
  const plain = (a: string | null | undefined) => (a ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return !!plain(address) && plain(address) !== plain(than);
}

/** "3 SQ", or null when it says nothing: a bare 1 is only the form's default. */
export function areaQuantity(quantity: number | string | null | undefined, unit: string | null | undefined): string | null {
  const n = Number(quantity) || 0;
  if (!n || (n === 1 && !unit)) return null;
  return unit ? `${quantity} ${unit}` : String(quantity);
}

/** Estimate-level photos that no roof area already shows (Submit files a defect's photos under its area). */
export function photosNotInAreas<T extends { storage_path: string }>(photos: T[], areaPhotos: Array<{ storage_path: string }>): T[] {
  const shown = new Set(areaPhotos.map((p) => p.storage_path));
  return photos.filter((p) => !shown.has(p.storage_path));
}
