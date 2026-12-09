/**
 * Default names for standard estimate line items. A row saved without a
 * description gets its category's name instead of failing validation, so
 * the quick-add buttons (Labor / Material / Travel) can be saved as they are.
 */
export type LineItemCategory = "material" | "labor" | "travel" | "other";

export const DEFAULT_LINE_ITEM_NAME: Record<LineItemCategory, string> = {
  material: "Material",
  labor: "Labor",
  travel: "Travel",
  other: "Other",
};

/** Returns the item unchanged when it has a name; otherwise the category's default name. */
export function withDefaultLineItemName<T extends { name: string; category: LineItemCategory }>(item: T): T {
  if (item.name.trim()) return item;
  return { ...item, name: DEFAULT_LINE_ITEM_NAME[item.category] ?? DEFAULT_LINE_ITEM_NAME.other };
}
