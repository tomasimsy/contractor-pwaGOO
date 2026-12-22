/**
 * Estimate draft state, reducer and calculation (Step 1 of the estimate
 * form rebuild).
 *
 * Pure TypeScript: no React, no I/O, no Supabase. The form will hold ONE
 * `EstimateDraft` and update it only through `estimateDraftReducer`.
 * Totals are never stored: `calculateEstimate` derives them from the draft
 * using the existing formulas in `financialCalculations.ts`, which remain
 * the single source of the arithmetic.
 *
 * Nothing imports this file yet. The existing form, PDF and portal code
 * are unchanged by this step.
 */
import {
  calculateDepositInvoiceAmount,
  calculateDocumentTotal,
  calculateLineItemTotal,
  calculateSubtotal,
  validateDepositAmount,
  validateDiscount,
} from "./financialCalculations";
import {
  DEFAULT_ESTIMATE_TERMS_TEMPLATE,
  type EstimateTermsTemplateKey,
} from "@/lib/estimateTerms";
import type { Estimate, EstimateLineItem } from "./estimateService";

// ============================================================
// Types
// ============================================================

export type EstimateType = "standard" | "roofing";

/** Default company profit added to every NEW estimate, as a percent of
 * cost (materials + labor + everything). The contractor can override it
 * per estimate. Existing estimates are never changed: they open at the
 * percent their stored markup already represents (0 for the many that
 * never used markup). */
export const DEFAULT_PROFIT_PERCENT = 60;

/** A line item row as the form edits it. Same fields the save path takes,
 * plus a stable `id` used only inside the draft (stripped before saving). */
export type EstimateDraftLineItem = Omit<EstimateLineItem, "total">;

export interface EstimateDraft {
  estimateType: EstimateType;
  clientId: string;
  projectId: string;
  propertyId: string;
  title: string;
  description: string;
  profileId: string;
  termsTemplate: EstimateTermsTemplateKey;
  lineItems: EstimateDraftLineItem[];
  /**
   * Roofing estimates take their subtotal from roof areas, not line items.
   * The form computes that figure and passes it in here. Ignored when
   * estimateType is "standard".
   */
  roofingSubtotal: number;
  /**
   * Flat-dollar markup. Kept for backward compatibility and as the value
   * actually stored on the estimate (invoices, the proposal PDF and the
   * reconciliation integrity check all read dollars). When markupPercent
   * is non-zero it is the source of truth and this field is derived from
   * it (subtotal * markupPercent / 100) by calculateEstimate.
   */
  markup: number;
  /**
   * Company profit as a percent of the cost (subtotal). Non-zero means
   * the dollar markup auto-calculates from the live cost; zero falls back
   * to the flat `markup` above (so older estimates and other callers are
   * unaffected).
   */
  markupPercent: number;
  discount: number;
  taxRate: number;
  depositAmount: number;
}

export interface EstimateCalculation {
  subtotal: number;
  markup: number;
  discount: number;
  taxRate: number;
  /** subtotal + markup - discount, before tax. */
  taxedBase: number;
  tax: number;
  total: number;
  depositAmount: number;
  /** Total minus deposit, never below zero. */
  balanceDue: number;
}

export type EstimateDraftField =
  | "title"
  | "client"
  | "discount"
  | "total"
  | "deposit"
  | "property";

export interface EstimateDraftIssue {
  field: EstimateDraftField;
  message: string;
}

// ============================================================
// Actions and reducer
// ============================================================

export type EstimateDraftAction =
  | { type: "setEstimateType"; value: EstimateType }
  | { type: "setClient"; clientId: string }
  | { type: "setProject"; projectId: string }
  | { type: "setProperty"; propertyId: string }
  | { type: "setTitle"; value: string }
  | { type: "setDescription"; value: string }
  | { type: "setProfile"; profileId: string }
  | { type: "setTermsTemplate"; value: EstimateTermsTemplateKey }
  | { type: "addLineItem"; item: EstimateDraftLineItem }
  | {
      type: "updateLineItem";
      id: string;
      patch: Partial<Omit<EstimateDraftLineItem, "id">>;
    }
  | { type: "removeLineItem"; id: string }
  | { type: "replaceLineItems"; items: EstimateDraftLineItem[] }
  | { type: "setRoofingSubtotal"; value: number }
  | { type: "setMarkup"; value: number }
  | { type: "setMarkupPercent"; value: number }
  | { type: "setDiscount"; value: number }
  | { type: "setTaxRate"; value: number }
  | { type: "setDeposit"; value: number }
  | { type: "restoreDraft"; draft: EstimateDraft };

/**
 * Seeds a draft from a saved estimate (edit) or from URL defaults (new).
 * Each field keeps the same fallback the form used before this helper
 * existed, so opening an estimate shows exactly the same values.
 */
export function draftFromEstimate(
  estimate: Estimate | undefined,
  options: { roofV2?: boolean; urlProjectId?: string; lineItems?: EstimateLineItem[] } = {}
): EstimateDraft {
  return {
    ...createEmptyEstimateDraft(),
    lineItems: (options.lineItems ?? []).map((li) => ({
      id: li.id,
      category: li.category,
      name: li.name,
      description: li.description,
      quantity: li.quantity,
      unitPrice: li.unitPrice,
      unit: li.unit ?? null,
      taxable: li.taxable,
      groupName: li.groupName ?? null,
    })),
    estimateType: estimate?.estimateType ?? (options.roofV2 ? "roofing" : "standard"),
    clientId: estimate?.clientId ?? "",
    projectId: estimate?.projectId ?? options.urlProjectId ?? "",
    // The estimate's own property; empty means its project's property.
    propertyId: estimate?.propertyId ?? "",
    title: estimate?.title ?? "",
    description: estimate?.description ?? "",
    profileId: estimate?.profileId ?? "",
    termsTemplate: estimate?.termsTemplate ?? DEFAULT_ESTIMATE_TERMS_TEMPLATE,
    markup: estimate?.markup ?? 0,
    // A new estimate gets the company default; an existing one opens at the
    // percent its stored markup already represents, so its total never moves.
    markupPercent: estimate
      ? estimate.subtotal > 0
        ? (estimate.markup / estimate.subtotal) * 100
        : 0
      : DEFAULT_PROFIT_PERCENT,
    discount: estimate?.discount ?? 0,
    taxRate: estimate?.taxRate ?? 0,
    depositAmount: estimate?.depositAmount ?? 0,
  };
}

/** Projects the form offers for a client: theirs, plus ones with no client.
 * The picked one always stays listed; with no client chosen, all are. */
export function projectsForClient<P extends { id: string; clientId: string | null }>(projects: P[], clientId: string, pickedId = ""): P[] {
  if (!clientId) return projects;
  return projects.filter((p) => !p.clientId || p.clientId === clientId || p.id === pickedId);
}

export function createEmptyEstimateDraft(): EstimateDraft {
  return {
    estimateType: "standard",
    clientId: "",
    projectId: "",
    propertyId: "",
    title: "",
    description: "",
    profileId: "",
    termsTemplate: DEFAULT_ESTIMATE_TERMS_TEMPLATE,
    lineItems: [],
    roofingSubtotal: 0,
    markup: 0,
    markupPercent: 0,
    discount: 0,
    taxRate: 0,
    depositAmount: 0,
  };
}

/**
 * Pure reducer. Returns a new object for every action that changes state
 * and the same object otherwise. It never mutates its input.
 */
export function estimateDraftReducer(
  state: EstimateDraft,
  action: EstimateDraftAction
): EstimateDraft {
  switch (action.type) {
    case "setEstimateType":
      return { ...state, estimateType: action.value };
    case "setClient":
      return { ...state, clientId: action.clientId };
    case "setProject":
      return { ...state, projectId: action.projectId };
    case "setProperty":
      return { ...state, propertyId: action.propertyId };
    case "setTitle":
      return { ...state, title: action.value };
    case "setDescription":
      return { ...state, description: action.value };
    case "setProfile":
      return { ...state, profileId: action.profileId };
    case "setTermsTemplate":
      return { ...state, termsTemplate: action.value };
    case "addLineItem":
      return { ...state, lineItems: [...state.lineItems, action.item] };
    case "updateLineItem": {
      if (!state.lineItems.some((li) => li.id === action.id)) return state;
      return {
        ...state,
        lineItems: state.lineItems.map((li) =>
          li.id === action.id ? { ...li, ...action.patch } : li
        ),
      };
    }
    case "replaceLineItems":
      return { ...state, lineItems: action.items };
    case "removeLineItem": {
      if (!state.lineItems.some((li) => li.id === action.id)) return state;
      return {
        ...state,
        lineItems: state.lineItems.filter((li) => li.id !== action.id),
      };
    }
    case "setRoofingSubtotal":
      return { ...state, roofingSubtotal: action.value };
    case "setMarkup":
      return { ...state, markup: action.value };
    case "setMarkupPercent":
      return { ...state, markupPercent: action.value };
    case "setDiscount":
      return { ...state, discount: action.value };
    case "setTaxRate":
      return { ...state, taxRate: action.value };
    case "setDeposit":
      return { ...state, depositAmount: action.value };
    case "restoreDraft":
      return action.draft;
  }
}

// ============================================================
// Calculation
// ============================================================

/**
 * Derives every money figure for a draft. Uses the existing formulas:
 * - subtotal: sum of quantity * unitPrice (standard), or roofingSubtotal
 *   (roofing)
 * - total: calculateDocumentTotal (subtotal + markup - discount, then tax)
 * - balanceDue: total - deposit, floored at 0
 *
 * No rounding is applied here, so the figures match what the form displays
 * today.
 */
export function calculateEstimate(draft: EstimateDraft): EstimateCalculation {
  const subtotal =
    draft.estimateType === "roofing"
      ? draft.roofingSubtotal
      : calculateSubtotal(
          draft.lineItems.map((li) => ({ total: calculateLineItemTotal(li) }))
        );

  // When a profit percent is set it drives the markup, auto-calculating
  // from the live cost; otherwise fall back to the flat-dollar markup so
  // older estimates and other callers behave exactly as before.
  const markup = draft.markupPercent
    ? subtotal * (draft.markupPercent / 100)
    : draft.markup;

  const doc = calculateDocumentTotal(
    subtotal,
    markup,
    draft.discount,
    draft.taxRate
  );

  return {
    subtotal,
    markup,
    discount: draft.discount,
    taxRate: draft.taxRate,
    taxedBase: doc.taxedBase,
    tax: doc.tax,
    total: doc.total,
    depositAmount: draft.depositAmount,
    balanceDue: Math.max(0, doc.total - calculateDepositInvoiceAmount(draft.depositAmount)),
  };
}

// ============================================================
// Validation
// ============================================================

export interface EstimateDraftValidationContext {
  /**
   * How many properties the selected client has. Only needed when no
   * project is chosen. When it is above 1, a property must be picked.
   */
  clientPropertyCount?: number;
}

/**
 * Pure validation for the save path. Returns every issue, not just the
 * first, so the form can show them together. An empty array means the
 * draft can be saved.
 *
 * These are the rules the form enforces today, moved here unchanged:
 * - a title is required
 * - a client or a project is required
 * - when there is no project and the client has several properties, a
 *   property must be picked
 * - the total cannot be negative
 * - the discount must be valid for the subtotal and markup
 *   (validateDiscount)
 * - the deposit must be valid for the total (validateDepositAmount)
 */
export function validateEstimateDraft(
  draft: EstimateDraft,
  context: EstimateDraftValidationContext = {}
): EstimateDraftIssue[] {
  const issues: EstimateDraftIssue[] = [];
  const calc = calculateEstimate(draft);

  if (!draft.title.trim()) {
    issues.push({ field: "title", message: "An estimate needs a title." });
  }

  if (!draft.projectId && !draft.clientId) {
    issues.push({
      field: "client",
      message: "Choose a client or a project for this estimate.",
    });
  }

  if (
    !draft.projectId &&
    draft.clientId &&
    (context.clientPropertyCount ?? 0) > 1 &&
    !draft.propertyId
  ) {
    issues.push({
      field: "property",
      message:
        "This client has more than one property. Choose which one this estimate is for.",
    });
  }

  if (calc.total < 0) {
    issues.push({
      field: "total",
      message:
        "The estimate total is negative. Lower the discount or raise the markup before saving.",
    });
  }

  const discountCheck = validateDiscount(calc.subtotal, calc.markup, calc.discount);
  if (!discountCheck.valid && discountCheck.message) {
    issues.push({ field: "discount", message: discountCheck.message });
  }

  const depositCheck = validateDepositAmount(calc.depositAmount, calc.total);
  if (!depositCheck.valid && depositCheck.message) {
    issues.push({ field: "deposit", message: depositCheck.message });
  }

  return issues;
}
