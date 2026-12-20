/**
 * Quick quote: turns picked catalog items plus labor/travel hours into
 * estimate lines. Pure, so it is tested without the form.
 */
import { catalogItem } from "@/lib/fieldCatalog";

export const DEFAULT_LABOR_RATE = 55;
const UNITS = ["EA", "SF", "SQFT", "SQ", "LF", "FT", "HR", "DAY", "LS"] as const;
export type QuoteUnit = (typeof UNITS)[number];

export interface QuoteMaterial { sku: string; quantity: number }
export interface QuoteInput {
  materials: QuoteMaterial[];
  techs: number;
  laborHours: number;
  travelHours: number;
  rate: number;
}
export interface QuoteLine {
  category: "material" | "labor" | "travel";
  name: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  unit: QuoteUnit | null;
  taxable: boolean;
}

/** Maps a catalog unit ("FT.", "Gallon", "Roll") to an estimate unit; unknown units become EA and are kept in the description. */
export function mapUnit(raw: string | null): { unit: QuoteUnit; note: string | null } {
  const u = (raw ?? "").trim().replace(/\.$/, "").toUpperCase();
  if (!u) return { unit: "EA", note: null };
  if ((UNITS as readonly string[]).includes(u)) return { unit: u as QuoteUnit, note: null };
  if (u === "EACH") return { unit: "EA", note: null };
  if (u === "FEET" || u === "FOOT") return { unit: "FT", note: null };
  return { unit: "EA", note: `Per ${raw!.trim().replace(/\.$/, "").toLowerCase()}` };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmtHours = (h: number) => `${h} hr${h === 1 ? "" : "s"}`;

export function buildQuoteLines(input: QuoteInput): QuoteLine[] {
  const lines: QuoteLine[] = [];
  for (const m of input.materials) {
    const item = catalogItem(m.sku);
    if (!item || !(m.quantity > 0)) continue;
    const { unit, note } = mapUnit(item.unit);
    lines.push({ category: "material", name: item.name, description: note, quantity: m.quantity, unitPrice: item.price, unit, taxable: true });
  }
  const techs = Math.max(1, Math.round(input.techs || 1));
  const crew = techs === 1 ? "1 tech" : `${techs} techs`;
  if (input.laborHours > 0) {
    lines.push({ category: "labor", name: "Labor", description: `${crew} × ${fmtHours(input.laborHours)}`, quantity: round2(techs * input.laborHours), unitPrice: input.rate, unit: "HR", taxable: false });
  }
  if (input.travelHours > 0) {
    lines.push({ category: "travel", name: "Travel", description: `${crew} × ${fmtHours(input.travelHours)}`, quantity: round2(techs * input.travelHours), unitPrice: input.rate, unit: "HR", taxable: false });
  }
  return lines;
}

export function quoteTotals(input: QuoteInput): { sell: number; cost: number } {
  let sell = 0;
  let cost = 0;
  for (const m of input.materials) {
    const item = catalogItem(m.sku);
    if (!item || !(m.quantity > 0)) continue;
    sell += item.price * m.quantity;
    cost += (item.cost ?? 0) * m.quantity;
  }
  const hours = Math.max(1, Math.round(input.techs || 1)) * (Math.max(0, input.laborHours) + Math.max(0, input.travelHours));
  sell += hours * input.rate;
  return { sell: round2(sell), cost: round2(cost) };
}
