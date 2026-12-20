/**
 * The materials catalog the field sheet looks SKUs up in: the real
 * 121-item RMM Carolinas list (sell prices only, no cost). Shipped in the
 * bundle so it works with no signal.
 */
import catalog from "@/lib/data/materials-catalog.json";

export interface CatalogItem {
  id: string;
  name: string;
  unit: string | null;
  price: number;
}

const BY_ID = new Map<string, CatalogItem>(
  (catalog.items as Array<{ id: string; name: string; unit: string | null; sell_price: number }>).map((i) => [
    i.id.toLowerCase(),
    { id: i.id, name: i.name, unit: i.unit, price: i.sell_price },
  ])
);

export function catalogItem(sku: string): CatalogItem | null {
  return BY_ID.get(sku.trim().toLowerCase()) ?? null;
}
