import { calculateTax, calculateRevisedTotal, calculateTotal } from "@/lib/utils/calculations";

/**
 * Single validation for an estimate's numbers. Called from the form hook
 * (useEstimateForm.save, for immediate feedback) and from saveEstimate
 * (the DB write path, so no caller can skip it). Returns a user-facing
 * message, or null when the input is valid.
 */

export type EstimateValidationInput = {
  markup: number;
  discount: number;
  taxRate: number;
  depositAmount: number;
  projects: {
    name: string;
    items: { name: string; quantity: number; unit_price: number }[];
  }[];
};

/** Round a money amount to whole cents. */
export const roundToCents = (value: number): number => Math.round(value * 100) / 100;

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const formatMoney = (value: number): string => `$${value.toFixed(2)}`;

export function validateEstimateInput(
  input: EstimateValidationInput,
  approvedChangeOrderTotal: number = 0
): string | null {
  for (const project of input.projects) {
    if (project.items.length > 0 && !project.name.trim()) {
      return "Every project with line items needs a name.";
    }
    for (const item of project.items) {
      if (!item.name.trim()) return "All line items must have a name";
      if (!isFiniteNumber(item.quantity) || item.quantity < 0) {
        return `Line item "${item.name}" has an invalid quantity. Quantity must be 0 or more.`;
      }
      if (!isFiniteNumber(item.unit_price) || item.unit_price < 0) {
        return `Line item "${item.name}" has an invalid unit price. Unit price must be 0 or more.`;
      }
    }
  }

  if (!isFiniteNumber(input.markup) || input.markup < 0) return "Markup must be a number of 0 or more.";
  if (!isFiniteNumber(input.discount) || input.discount < 0) return "Discount must be a number of 0 or more.";
  if (!isFiniteNumber(input.taxRate) || input.taxRate < 0 || input.taxRate > 100) {
    return "Tax rate must be between 0 and 100%.";
  }
  if (!isFiniteNumber(input.depositAmount) || input.depositAmount < 0) {
    return "Deposit must be a number of 0 or more.";
  }

  // Same math as saveEstimate: item totals are rounded to cents, tax is
  // calculateTax on the items subtotal, and total follows calculateRevisedTotal.
  const subtotal = roundToCents(
    input.projects.reduce(
      (sum, p) => sum + p.items.reduce((s, item) => s + roundToCents(item.quantity * item.unit_price), 0),
      0
    )
  );
  const tax = calculateTax(subtotal, input.taxRate);

  if (roundToCents(input.discount) > roundToCents(subtotal + input.markup)) {
    return `Discount (${formatMoney(input.discount)}) cannot be more than the subtotal plus markup (${formatMoney(subtotal + input.markup)}).`;
  }

  const total = roundToCents(calculateRevisedTotal(subtotal, input.markup, input.discount, tax, approvedChangeOrderTotal));
  if (total < 0 || calculateTotal(subtotal, input.markup, input.discount, tax) < 0) {
    return "The estimate total cannot be negative.";
  }

  if (roundToCents(input.depositAmount) > total) {
    return `Deposit (${formatMoney(input.depositAmount)}) cannot be more than the estimate total (${formatMoney(total)}).`;
  }

  return null;
}
