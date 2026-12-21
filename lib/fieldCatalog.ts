/**
 * The materials catalog (real 121-item RMM Carolinas list), shipped in the
 * bundle so it works with no signal. `price` is the sell price, `cost` the
 * actual unit cost (null when the sheet has none).
 */
import catalog from "@/lib/data/materials-catalog.json";

export interface CatalogItem {
  id: string;
  name: string;
  unit: string | null;
  price: number;
  cost: number | null;
  category: string;
}

type RawItem = { id: string; name: string; unit: string | null; sell_price: number; cost?: number | null; category?: string };

export const CATALOG: CatalogItem[] = (catalog.items as RawItem[]).map((i) => ({
  id: i.id,
  name: i.name,
  unit: i.unit,
  price: i.sell_price,
  cost: typeof i.cost === "number" ? i.cost : null,
  category: i.category ?? "Other",
}));

const BY_ID = new Map<string, CatalogItem>(CATALOG.map((i) => [i.id.toLowerCase(), i]));

export function catalogItem(sku: string): CatalogItem | null {
  return BY_ID.get(sku.trim().toLowerCase()) ?? null;
}

/** Items whose SKU, name or category contains every word of the query. */
export function searchCatalog(query: string, limit = 30): CatalogItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return CATALOG.slice(0, limit);
  return CATALOG.filter((i) => {
    const hay = `${i.id} ${i.name} ${i.category}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).slice(0, limit);
}
