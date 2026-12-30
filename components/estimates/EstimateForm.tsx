"use client";

/**
 * Estimate Create/Edit form — replaces an earlier draft of this same
 * file that was built against lib/services-context.tsx's standalone
 * <ServicesProvider>/useServices() (a separate, PROP-driven context,
 * never wired into app/layout.tsx or any real route — confirmed via a
 * repo-wide grep: nothing under app/(app) imports it). That version
 * was unreachable dead code, not "the existing system" to extend; the
 * real, live provider every other page (Clients, Projects) actually
 * uses is components/providers/ServicesProvider.tsx, which is what
 * this version reads from. Building on the orphaned one would have
 * been the parallel estimate system this module is explicitly not
 * supposed to create.
 *
 * This component's job is display + input collection ONLY — every
 * total shown comes back from financialCalculations.ts (the same
 * functions EstimateService itself delegates to), never computed
 * ad hoc here.
 */
import Link from "next/link";
import { formatMoney } from "@/lib/format";
import { afterEstimateSave } from "@/lib/services/totalApprovalWorkflow";
import { buttonClass } from "@/components/ui/Button";
import { createContext, forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useReducer, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import {
  createEmptyRoofScope,
  detachSavedAreas,
  lineRowsProblem,
  roofScopeProblem,
  roofScopeReducer,
  toAreaLineItemsUpdater,
  toAreasUpdater,
  type AreaLineItemsUpdate,
  type AreasUpdate,
} from "@/lib/services/roofScopeDraft";
import {
  calculateEstimate,
  draftFromEstimate,
  estimateDraftReducer,
  createEmptyEstimateDraft,
  projectsForClient,
  validateEstimateDraft,
  type EstimateDraft,
  type EstimateDraftField,
  type EstimateType,
} from "@/lib/services/estimateDraft";
import { ROOFING_AREA_QUANTITY_UNITS } from "@/lib/services/roofingAreaService";
import type { RoofingAreaTemplate } from "@/lib/services/roofingAreaTemplateService";
import type { DraftAreaLineItem } from "@/components/estimates/RoofingAreaLineItemEditor";

const SectionStyleContext = createContext<"card" | "document">("card");
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { hidesMobileBottomNav } from "@/lib/layout/mobileBottomNav";
import { Building2, FileText, Home, ListChecks, Calculator, Camera } from "lucide-react";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { LineItemEditor, type DraftLineItem } from "./LineItemEditor";
import { RoofingAreasEditorV2, type RoofingAreasEditorV2Ref } from "./RoofingAreasEditorV2";
import { EstimatePhotosEditor } from "./EstimatePhotosEditor";
import { ROOFING_LINE_ITEMS_ENABLED } from "@/lib/featureFlags";
import { Modal } from "@/components/ui/Modal";
import { ProjectForm } from "@/components/projects/ProjectForm";
import { PropertyForm } from "@/components/properties/PropertyForm";
import { formatPropertyAddress, type Property } from "@/lib/services/propertyService";
import { ClientForm } from "@/components/clients/ClientForm";
import { NumberField } from "@/components/ui/NumberField";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { calculateAreaRepairCost } from "@/lib/services/financialCalculations";
import { createEstimateForClient, resolveProjectForClient } from "@/lib/services/estimateCreationWorkflow";
import { EMERGENCY_ROOF_RESPONSE_TEMPLATE, EMERGENCY_ROOF_AREA_TEMPLATE } from "@/lib/estimateQuickTemplates";
import { autoResizeTextarea } from "@/lib/autoResizeTextarea";
import type { Estimate, EstimateLineItem } from "@/lib/services/estimateService";
import {
  ESTIMATE_TERMS_TEMPLATE_OPTIONS,
  type EstimateTermsTemplateKey,
} from "@/lib/estimateTerms";
import type { EstimatePhoto } from "@/lib/services/estimatePhotoService";
import type { RoofingArea } from "@/lib/services";
import type { Project } from "@/lib/services/projectService";
import type { Client } from "@/lib/services/clientService";
import type { CompanyProfile } from "@/lib/services/companyProfileService";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { FieldScheduleSection, type FieldScheduleSectionRef } from "./FieldScheduleSection";
import { QuickQuotePanel } from "./QuickQuotePanel";
import type { QuoteLine } from "@/lib/quickQuote";
import { HOW_IT_WORKS } from "@/lib/howItWorks";


/* ------------------------------------------------------------------
 * PRESENTATION ONLY
 * ------------------------------------------------------------------
 * Everything below this comment is layout, spacing and colour. No
 * field was added, removed, renamed or re-wired; every input keeps the
 * exact value/onChange/required/disabled it had, and every conditional
 * (roofV2, estimateType, typeLocked, `estimate` present) is unchanged.
 *
 * The form was one flat 3xl column of ~14 equally-weighted blocks, so
 * nothing signalled where one concern ended and the next began — and
 * the per-area photo upload ended up buried a thousand pixels inside
 * an unlabelled card (reported live: "I'm not seeing where I can
 * upload photos for each area"). These sections exist to make the
 * shape of the form legible at a glance.
 * ------------------------------------------------------------------ */

/** One shared input style. Previously this exact class string was
 * repeated on all ten inputs, which is how they drifted apart. */
/* ------------------------------------------------------------------
 * COLOUR RULE FOR THIS FILE: token classes only. NO `dark:` variants.
 * ------------------------------------------------------------------
 * This app switches themes with `data-theme` on <html> (app/layout.tsx),
 * chosen deliberately so a user's explicit setting can override their
 * OS. But Tailwind v4's `dark:` variant defaults to
 * `@media (prefers-color-scheme: dark)`, and globals.css declares no
 * `@custom-variant dark` — so `dark:` fires off the OS setting and is
 * completely disconnected from the theme the app is actually rendering.
 *
 * With the app on LIGHT and the OS on DARK, an earlier version of this
 * form applied dark-mode colours over a white page: measured at
 * near-white text (lab 97.8) on a var(--doc-surface) background. Unreadable.
 *
 * `bg-card`, `text-foreground`, `border-input`, `bg-muted`,
 * `text-muted-foreground`, `text-primary` all resolve through the CSS
 * variables that data-theme actually swaps, so they are correct in both
 * themes with no variant needed. Use those. */
const FIELD =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30:text-emerald-400/40";

const LABEL = "text-xs font-semibold text-foreground";

/** A titled, colour-headed panel. The icon + tinted header is what
 * makes the form scannable without reading every label. */
function Section({
  icon: Icon,
  title,
  hint,
  headerRight,
  accent = true,
  flush = false,
  children,
}: {
  icon: typeof FileText;
  title: string;
  hint?: string;
  /** Renders inline in the header row, right-aligned — e.g. the
   * Standard/Roofing pill toggle. Replaces the old pattern of
   * absolutely-positioning controls over the body and padding the
   * body down to clear them (which is where the extra top gap on
   * "Client & Project" came from). */
  headerRight?: ReactNode;
  /** Tinted surface + left accent rail. Used for the PHOTO sections so
   * they are recognisable at a glance while scanning past text fields —
   * same footprint, more contrast. */
  accent?: boolean;
  /** Drop the body padding so children sit flush against the section
   * border.
   *
   * For "Scope — Roof Areas", whose children are ALREADY self-contained
   * bordered cards with their own green header bars. Padding there
   * produced a box inside a box: a green section header, a 12px inset,
   * then a green area header — two frames of chrome and a wasted gutter
   * on each side for no separation the area's own border wasn't already
   * providing. Flush, the section header reads as the heading FOR the
   * area cards rather than as a second container around them.
   *
   * Only for children that are full-width blocks; bare form fields
   * still want the padded default. */
  flush?: boolean;
  children: ReactNode;
}) {
  const style = useContext(SectionStyleContext);
  if (style === "document") {
    // Sits inside a StepCard, so it is a heading and a divider, not a second box.
    return (
      <section className="border-t border-[var(--doc-line)] pt-3">
        <header className="flex min-h-8 items-center gap-2">
          <h3 className="text-[13px] font-semibold text-[var(--doc-ink)]">{title}</h3>
          {hint && <span className="hidden text-xs text-[var(--doc-hint)] sm:block">{hint}</span>}
          {headerRight && <span className="ml-auto">{headerRight}</span>}
        </header>
        <div className="mt-2 space-y-3 empty:hidden">{children}</div>
      </section>
    );
  }
  return (
    <section
      className={`overflow-hidden rounded-xl border shadow-xs ${
        accent ? "border-primary/25 bg-primary/5" : "border-border bg-card"
      }`}
    >
      <header
        className={`flex items-baseline gap-2 border-b px-3 py-2.5 sm:px-4 ${
          accent ? "border-primary/20 bg-primary/10" : "border-border bg-muted/40"
        }`}
      >
        <Icon className={`size-4 shrink-0 translate-y-0.5 ${accent ? "text-primary" : "text-primary"}`} />
        <h2 className={`text-xs font-bold uppercase tracking-wider ${accent ? "text-primary" : "text-foreground"}`}>{title}</h2>
        {hint && <span className="ml-auto hidden text-[11px] text-muted-foreground sm:block">{hint}</span>}
        {headerRight && <span className={hint ? "" : "ml-auto"}>{headerRight}</span>}
      </header>
      {/* 12px of inner padding on phones, the original 16px from `sm`
          up. Section padding stacks on top of the page gutter, so this
          is 8px of usable width per row recovered where it is scarcest.
          `flush` drops it entirely — see the prop's note. */}
      {/* `flush` keeps a bottom gutter only: the section header then
          butts directly against the first area's own header (the point
          of combining them), while the trailing "Add Another Area"
          button still gets clearance from the section's bottom border
          instead of sitting on it. */}
      <div className={flush ? "px-2 pb-2" : "space-y-4 p-3 sm:p-4"}>{children}</div>
    </section>
  );
}

const STEP_LABELS = ["Client", "Job and roof areas", "Pricing"];

/** Plain boolean check. A type guard here would narrow `layout` in the
 * classic branch, where the document-only checks below would then fail. */
const isDocLayout = (value: string): boolean => value === "document";

/** Document-layout steps: one slide each on phones, stacked on desktop. */
const DOC_STEP_LABELS = ["Who and where", "What", "Scope", "Price"];

/** Which document step (index into DOC_STEP_LABELS) each validation field
 * lives on, so a failed Create can jump the user straight to it. */
const DOC_FIELD_STEP: Record<EstimateDraftField, number> = {
  client: 0,
  property: 0,
  title: 1,
  total: 3,
  discount: 3,
  deposit: 3,
};

/** Plain names for the missing-info summary shown on a failed Create. */
const FIELD_LABEL: Record<EstimateDraftField, string> = {
  client: "Client or project",
  property: "Property",
  title: "Title",
  total: "Total",
  discount: "Discount",
  deposit: "Deposit",
};

/** The area that holds item and labour rows which are not roof work. */
const GENERAL_AREA_NAME = "General items";

// Document-style tables (the cost-estimate layout).
const DOC_TABLE = "w-full border-collapse text-[13px]";
const DOC_BAND = "bg-[var(--doc-tint)] text-[var(--doc-muted)]";
const DOC_BODY = "bg-[var(--doc-surface)]";
const DOC_ROW = "";
const DOC_LABEL = "w-28 bg-[var(--doc-tint)] px-3 py-1 text-[var(--doc-muted)]";
const DOC_VALUE = "px-3 py-1";
const DOC_FIELD = "w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 py-1 text-[var(--doc-ink)]";
// Inputs in the item, labour, and totals tables look like plain text until hovered or focused.
const DOC_CELL_INPUT = "w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[var(--doc-ink)] outline-none hover:border-[var(--doc-line)] focus:border-[var(--doc-accent-strong)]";

/** Unsaved new-estimate drafts live in this browser only (no server write).
 * Roof areas are not part of the draft and are not kept here. */
const DRAFT_STORAGE_KEY = "contractor-pwa:estimate-draft:new";

/** Roof areas and their line items live outside EstimateDraft (roofScope),
 * so they are saved next to the draft in the same envelope. */
interface SavedRoofScope {
  areas: RoofingArea[];
  areaLineItems: Record<string, DraftAreaLineItem[]>;
}

function readSavedDraft(): { draft: EstimateDraft; roofScope: SavedRoofScope; saveId?: string } | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      version?: number;
      draft?: Partial<EstimateDraft>;
      roofScope?: Partial<SavedRoofScope>;
      /** Set when Create was pressed: the id that save used. */
      saveId?: string;
    };
    if (parsed?.version !== 1 || !parsed.draft) return null;
    return {
      draft: { ...createEmptyEstimateDraft(), ...parsed.draft },
      roofScope: detachSavedAreas({
        areas: Array.isArray(parsed.roofScope?.areas) ? parsed.roofScope.areas : [],
        areaLineItems: parsed.roofScope?.areaLineItems ?? {},
      }),
      saveId: parsed.saveId,
    };
  } catch {
    return null;
  }
}

function writeSavedDraft(draft: EstimateDraft, roofScope: SavedRoofScope, saveId?: string) {
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, draft, roofScope, saveId }));
  } catch {
    // Storage full or blocked: the form still works, just without a draft.
  }
}

/** True when nothing the user typed would be lost by dropping the draft. */
function isBlankDraft(draft: EstimateDraft): boolean {
  return (
    !draft.title.trim() &&
    !draft.description.trim() &&
    !draft.clientId &&
    !draft.projectId &&
    draft.lineItems.length === 0
  );
}

function clearSavedDraft() {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

/** Validation messages keyed by field. Empty until the user tries to create
 * or save; then it follows the draft live, so a message clears once fixed. */
const FieldErrorContext = createContext<Partial<Record<EstimateDraftField, string>>>({});

function FieldError({ field }: { field: EstimateDraftField }) {
  const message = useContext(FieldErrorContext)[field];
  if (!message) return null;
  return <p className="text-[11px] font-medium leading-snug text-[var(--doc-danger)]">{message}</p>;
}

const DOC_COMPACT_CONTROL ="h-11 lg:h-8 w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 lg:px-2.5 text-[13px] text-[var(--doc-ink)] focus:border-[var(--doc-accent-strong)] focus:outline-none";

const FORM_CONTROL = "h-9 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2.5 text-[13px] text-[var(--doc-ink)] focus:border-[var(--doc-accent-strong)] focus:outline-none";
/** Pricing & Totals. Owns only its own collapse state; every figure and
 * setter comes in as a prop from EstimateForm, which owns the draft. */
interface PricingSectionProps {
  layout: "classic" | "steps" | "document";
  estimateType: "standard" | "roofing";
  roofingAreas: RoofingArea[];
  areaLineItems: Record<string, DraftAreaLineItem[]>;
  lineItems: DraftLineItem[];
  /** Required fields that are still empty, by the name shown on the form. */
  missing: string[];
  errorCount: number;
  total: number;
  /** Computed profit in dollars (cost × markupPercent), for display only. */
  markup: number;
  /** Company profit as a percent of the cost; the editable field. */
  markupPercent: number;
  discount: number;
  taxRate: number;
  depositAmount: number;
  setMarkupPercent: (n: number) => void;
  setDiscount: (n: number) => void;
  setTaxRate: (n: number) => void;
  setDepositAmount: (n: number) => void;
}

/** Terms show as a one-line summary with a Change control; the selector
 * only opens on request. The default template is almost never changed. */
function TermsPicker({
  termsTemplate,
  setTermsTemplate,
}: {
  termsTemplate: EstimateTermsTemplateKey;
  setTermsTemplate: (value: EstimateTermsTemplateKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = ESTIMATE_TERMS_TEMPLATE_OPTIONS.find((t) => t.key === termsTemplate)?.label ?? "Standard";
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
      <div className="flex items-center justify-between gap-2">
        <span>Terms</span>
        <button type="button" onClick={() => setOpen((v) => !v)} className="-my-3.5 py-3.5 text-[12px] font-medium text-[var(--doc-accent-strong)] hover:underline lg:my-0 lg:py-0">
          {open ? "Done" : "Change"}
        </button>
      </div>
      {open ? (
        <select value={termsTemplate} onChange={(e) => setTermsTemplate(e.target.value as EstimateTermsTemplateKey)} aria-label="Terms and conditions" className={DOC_COMPACT_CONTROL}>
          {ESTIMATE_TERMS_TEMPLATE_OPTIONS.map((t) => (
            <option key={t.key} value={t.key}>{t.label}</option>
          ))}
        </select>
      ) : (
        <span className="truncate text-[13px] font-medium text-[var(--doc-ink)]">{current}</span>
      )}
    </div>
  );
}

/** A pricing adjustment that stays hidden behind an "+ Add" row until it is
 * needed. It opens on its own when the saved value is already non-zero. */
function OptionalField({
  label,
  value,
  onChange,
  suffix,
  error,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  suffix?: string;
  error?: EstimateDraftField;
}) {
  const [open, setOpen] = useState(value !== 0);
  if (!open) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-3 lg:min-h-0">
        <span>{label}</span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-11 text-[12px] font-semibold text-[var(--doc-accent-strong)] hover:underline lg:min-h-0"
        >
          + Add {label.toLowerCase()}
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <div className="flex min-h-11 items-center justify-between gap-3 lg:min-h-0">
        <span>{label}</span>
        <span className="flex items-center gap-1">
          <NumberField
            value={value}
            onValueChange={(n) => onChange(n)}
            aria-label={label}
            className="h-11 w-24 lg:h-[30px] rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 text-right text-[13px] text-[var(--doc-accent-strong)] focus:border-[var(--doc-accent-strong)] focus:outline-none"
          />
          {suffix && <span className="text-[13px] text-[var(--doc-accent-strong)]">{suffix}</span>}
          <button
            type="button"
            aria-label={`Remove ${label.toLowerCase()}`}
            onClick={() => {
              onChange(0);
              setOpen(false);
            }}
            className="ml-1 size-11 text-[16px] lg:size-6 leading-none text-[var(--doc-muted)] hover:text-[var(--doc-ink)]"
          >
            ×
          </button>
        </span>
      </div>
      {error && <FieldError field={error} />}
    </div>
  );
}

function PricingSection({
  layout,
  estimateType,
  roofingAreas,
  areaLineItems,
  lineItems,
  missing,
  errorCount,
  total,
  markup,
  markupPercent,
  discount,
  taxRate,
  depositAmount,
  setMarkupPercent,
  setDiscount,
  setTaxRate,
  setDepositAmount,
}: PricingSectionProps) {
  const [pricingOpen, setPricingOpen] = useState(true);
  if (layout === "document") {
    const itemLines = estimateType === "roofing" ? roofingAreas.flatMap((area) => areaLineItems[area.id] ?? []) : lineItems;
    const sumOf = (category: "material" | "labor") =>
      itemLines.filter((item) => (category === "labor") === (item.category === "labor")).reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    // Roofing costs are entered on each area (Material / Labor) as well as
    // in its line items, so the breakdown adds both sources.
    const areaSum = (key: "materialCost" | "laborCost") =>
      estimateType === "roofing" ? roofingAreas.reduce((sum, area) => sum + (Number(area[key]) || 0), 0) : 0;
    const row = "flex min-h-11 items-center justify-between gap-3 lg:min-h-0";
    // Desktop: the right column, always in view beside steps 1 to 3.
    return (
      <StepCard n={4} title="Price" errors={errorCount} className="lg:sticky lg:top-6 lg:col-start-2 lg:row-start-2 lg:row-span-4 lg:self-start">
        <div className="text-[30px] font-semibold leading-none tabular-nums text-[var(--doc-ink)]">{formatMoney(total)}</div>
        <div className="border-t border-[var(--doc-line)] pt-3 text-[13px] text-[var(--doc-label)] lg:space-y-2">
          <div className={row}><span>Items</span><span className="font-medium tabular-nums">{formatMoney(sumOf("material") + areaSum("materialCost"))}</span></div>
          <div className={row}><span>Labor</span><span className="font-medium tabular-nums">{formatMoney(sumOf("labor") + areaSum("laborCost"))}</span></div>
          <div className={row}>
            <span className="flex items-center gap-1.5">
              Profit
              <NumberField
                min="0"
                // Worked back from a saved dollar profit, so it can carry many decimals.
                value={Math.round(markupPercent * 100) / 100}
                onValueChange={setMarkupPercent}
                aria-label="Profit percent"
                className="h-11 w-16 rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-1.5 text-right text-[13px] text-[var(--doc-ink)] focus:border-[var(--doc-accent-strong)] focus:outline-none lg:h-[30px]"
              />
              <span>%</span>
            </span>
            <span className="font-medium tabular-nums">{formatMoney(markup)}</span>
          </div>
          <OptionalField label="Discount" value={discount} onChange={setDiscount} error="discount" />
          <OptionalField label="Tax" value={taxRate} onChange={setTaxRate} suffix="%" />
          <OptionalField label="Deposit" value={depositAmount} onChange={setDepositAmount} error="deposit" />
        </div>
        {depositAmount > 0 && (
          <div className="flex justify-between border-t border-[var(--doc-line)] pt-3 text-sm font-semibold text-[var(--doc-ink)]">
            <span>Balance after deposit</span>
            <span className="tabular-nums">{formatMoney(Math.max(0, total - depositAmount))}</span>
          </div>
        )}
        <FieldError field="total" />
        {(missing.length > 0 || total === 0) && (
          <div className="space-y-1 border-t border-[var(--doc-line)] pt-3 text-[13px]">
            {missing.length > 0 && <p className="font-medium text-[var(--doc-warn)]">Still needed: {missing.join(", ")}</p>}
            {total === 0 && <p className="text-[var(--doc-muted)]">No price yet. You can save now and add it later.</p>}
          </div>
        )}
      </StepCard>
    );
  }
  return (

  <Section icon={Calculator} title="Pricing & Totals">
    <div className="flex justify-end -mt-1">
      <button
        type="button"
        onClick={() => setPricingOpen(!pricingOpen)}
        className="text-muted-foreground hover:text-foreground transition-transform p-1"
        aria-label={pricingOpen ? "Collapse" : "Expand"}
      >
        <svg
          className={`w-4 h-4 transition-transform duration-200 ${pricingOpen ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
    </div>

    <div
      className={`overflow-hidden transition-all duration-200 ease-in-out ${
        pricingOpen ? "max-h-[1000px] opacity-100" : "max-h-0 opacity-0"
      }`}
    >
      <div className="space-y-2 pt-1">
        <>
        {/* Four fields in a tight grid */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          <div className="space-y-0.5">
            <label className="block text-[9px] font-medium text-foreground/70 uppercase tracking-wider">Profit %</label>
            <NumberField
              min="0"
              value={markupPercent}
              onValueChange={(n) => setMarkupPercent(n)}
              className="w-full rounded border border-input bg-background px-1.5 py-1 text-xs focus:border-ring focus:outline-none"
            />
          </div>
          <div className="space-y-0.5">
            <label className="block text-[9px] font-medium text-foreground/70 uppercase tracking-wider">Discount</label>
            <NumberField
              value={discount}
              onValueChange={(n) => setDiscount(n)}
              className="w-full rounded border border-input bg-background px-1.5 py-1 text-xs focus:border-ring focus:outline-none"
            />
          </div>
          <div className="space-y-0.5">
            <label className="block text-[9px] font-medium text-foreground/70 uppercase tracking-wider">Tax %</label>
            <NumberField
              value={taxRate}
              onValueChange={(n) => setTaxRate(n)}
              className="w-full rounded border border-input bg-background px-1.5 py-1 text-xs focus:border-ring focus:outline-none"
            />
          </div>
          <div className="space-y-0.5">
            <label className="block text-[9px] font-medium text-foreground/70 uppercase tracking-wider">Deposit</label>
            <NumberField
              value={depositAmount}
              onValueChange={(n) => setDepositAmount(n)}
              className="w-full rounded border border-input bg-background px-1.5 py-1 text-xs focus:border-ring focus:outline-none"
            />
          </div>
        </div>

        {/* Total card – much smaller */}
        <div className="flex items-baseline justify-between rounded border border-border bg-muted/50 px-3 py-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total</span>
          <span className="text-lg font-bold text-foreground">{formatMoney(total)}</span>
        </div>
        </>
      </div>
    </div>
  </Section>
  );
}


/** Client, project, property and terms. The document layout and the
 * classic layout are two presentations of the same fields; both read and
 * write the same draft values passed in as props. */
interface JobSectionProps {
  layout: "classic" | "steps" | "document";
  estimateType: EstimateType;
  setEstimateType: (value: EstimateType) => void;
  typeLocked: boolean;
  roofV2: boolean;
  projects: Project[];
  clients: Client[];
  projectId: string;
  setProjectId: (value: string) => void;
  manualClientId: string;
  setManualClientId: (value: string) => void;
  selectedProject: Project | undefined;
  clientProperties: Property[];
  propertyId: string;
  setPropertyId: (value: string) => void;
  pickedProjectProperty: Property | null;
  /** Property stays a dropdown (with "+ Add a property") when a project is
   * picked: the property is saved per estimate (estimates.property_id). */
  propertyPickableWithProject?: boolean;
  /** Text for a Project option. Jobs made on Auto share the name
   * "<Client> Project", so the property is added to tell them apart. */
  projectLabel?: (project: Project) => string;
  /** Set when the client's properties could not be loaded. */
  propertyLoadError?: string | null;
  /** A signed estimate keeps its customer: its signature and invoice are theirs. */
  clientLocked?: boolean;
  termsTemplate: EstimateTermsTemplateKey;
  setTermsTemplate: (value: EstimateTermsTemplateKey) => void;
  setShowNewProjectModal: (value: boolean) => void;
  setShowNewClientModal: (value: boolean) => void;
  setShowNewPropertyModal: (value: boolean) => void;
}

/** Select value for the "+ Add a property…" option; never saved. */
const ADD_PROPERTY_OPTION = "__add_property__";

function JobSection({
  layout, estimateType, setEstimateType, typeLocked, roofV2, projects, clients,
  projectId, setProjectId, manualClientId, setManualClientId, selectedProject,
  clientProperties, propertyId, setPropertyId, pickedProjectProperty, propertyPickableWithProject = false, projectLabel = (p) => p.name, propertyLoadError = null, clientLocked = false,
  termsTemplate, setTermsTemplate, setShowNewProjectModal, setShowNewClientModal,
  setShowNewPropertyModal,
}: JobSectionProps) {
  // Whose properties the dropdown lists: the picked project's client, else the chosen client.
  // Matches propertyListClientId in EstimateForm; a project with no client lists none.
  const propertyClientId = projectId ? (selectedProject?.clientId ?? "") : manualClientId;
  // With a project picked, the dropdown shows the project's property unless
  // one was picked for a project that has none yet.
  const propertyValue = projectId ? (propertyId || pickedProjectProperty?.id || "") : propertyId;
  if (layout === "document") {
          const selectedClient = clients.find((c) => c.id === manualClientId);
          return (
            <>
            <div>
              <div id="client" className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-baseline gap-2 text-xs font-medium text-[var(--doc-muted)]">
                    <span>Client</span>
                    <span className="min-w-0 truncate text-[11px] font-normal text-[var(--doc-hint)]">
                      Phone {selectedClient?.phone || "—"} · Email {selectedClient?.email || "—"}
                    </span>
                    {!clientLocked && <button type="button" onClick={() => setShowNewClientModal(true)} className="ml-auto shrink-0 -my-3.5 py-3.5 text-[12px] font-medium text-[var(--doc-accent-strong)] hover:underline lg:my-0 lg:py-0">
                      + New client
                    </button>}
                  </div>
                  <select value={manualClientId} onChange={(e) => setManualClientId(e.target.value)} aria-label="Client" disabled={clientLocked} title={clientLocked ? "The client can’t change on a signed or half-saved estimate" : undefined} className={`${DOC_COMPACT_CONTROL} disabled:opacity-70`}>
                    <option value="">No client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <FieldError field="client" />
                </div>
                {projectId && !propertyPickableWithProject ? (
                  <div className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
                    Property
                    <span className="min-w-0 truncate text-sm font-normal text-[var(--doc-ink)]">
                      {pickedProjectProperty
                        ? (pickedProjectProperty.nickname || formatPropertyAddress(pickedProjectProperty))
                        : "None on this project"}
                    </span>
                  </div>
                ) : (
                  <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
                    Property
                    <span className="flex items-center gap-2">
                      <select
                        value={propertyValue}
                        onChange={(e) => {
                          // The last option opens the New Property form instead of being a value.
                          if (e.target.value === ADD_PROPERTY_OPTION) setShowNewPropertyModal(true);
                          else setPropertyId(e.target.value);
                        }}
                        aria-label="Property"
                        disabled={!propertyClientId}
                        className={`${DOC_COMPACT_CONTROL} min-w-0 flex-1`}
                      >
                        <option value="">
                          {!propertyClientId
                            ? (projectId ? "None on this project" : "Choose a client first")
                            : propertyLoadError
                              ? "Not loaded"
                            : clientProperties.length === 0
                              ? "No properties yet"
                              : projectId
                                ? "None on this project"
                              : clientProperties.length > 1
                                ? "Choose a property…"
                                : "No property"}
                        </option>
                        {clientProperties.map((p) => (
                          <option key={p.id} value={p.id}>{p.nickname || formatPropertyAddress(p)}</option>
                        ))}
                        {propertyClientId && <option value={ADD_PROPERTY_OPTION}>+ Add a property…</option>}
                      </select>
                      <FieldError field="property" />
                      {propertyClientId && (
                        <button type="button" onClick={() => setShowNewPropertyModal(true)} className={`shrink-0 -my-3.5 py-3.5 text-[12px] font-medium text-[var(--doc-accent-strong)] hover:underline lg:my-0 lg:py-0${clientProperties.length === 0 ? " rounded border border-[var(--doc-accent-strong)] px-1.5 py-0.5" : ""}`}>
                          {clientProperties.length === 0 ? "+ Add property" : "+ New"}
                        </button>
                      )}
                    </span>
                    {propertyLoadError && (
                      <span role="alert" className="text-[11px] font-normal text-danger">{propertyLoadError}</span>
                    )}
                  </label>
                )}
                <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
                  Project
                  <span className="flex items-center gap-2">
                    <select value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project" className={`${DOC_COMPACT_CONTROL} min-w-0 flex-1`}>
                      <option value="">Auto — use the client’s project</option>
                      {projectsForClient(projects, manualClientId, projectId).map((p) => (
                        <option key={p.id} value={p.id}>{projectLabel(p)}</option>
                      ))}
                    </select>
                    <button type="button" onClick={() => setShowNewProjectModal(true)} className="shrink-0 -my-3.5 py-3.5 text-[12px] font-medium text-[var(--doc-accent-strong)] hover:underline lg:my-0 lg:py-0">+ New</button>
                  </span>
                </label>
              </div>
            </div>
            </>
          );
  }
  return (
    <>
  <Section
    icon={Building2}
    title="Client & Project"
    headerRight={
      !roofV2 && (
        <div className="flex gap-0.5">
          <label
        className={`flex cursor-pointer items-center rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
          estimateType === "standard"
            ? "border-primary bg-primary text-white"
            : "border-input bg-transparent text-muted-foreground hover:bg-muted/30"
        } ${typeLocked ? "cursor-not-allowed  " : ""}`}
      >
            <input
              type="radio"
              name="estimateType"
              value="standard"
              checked={estimateType === "standard"}
              disabled={typeLocked}
              onChange={(e) => setEstimateType(e.target.value as "standard" | "roofing")}
              className="hidden"
            />
            Standard
          </label>
          <label
        className={`flex cursor-pointer items-center rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
          estimateType === "roofing"
            ? "border-primary bg-primary text-white"
            : "border-input bg-transparent text-muted-foreground hover:bg-muted/30"
        } ${typeLocked ? "cursor-not-allowed  " : ""}`}
      >
            <input
              type="radio"
              name="estimateType"
              value="roofing"
              checked={estimateType === "roofing"}
              disabled={typeLocked}
              onChange={(e) => setEstimateType(e.target.value as "standard" | "roofing")}
              className="hidden"
            />
            Roofing
          </label>
        </div>
      )
    }
  >
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Project column – unchanged */}
        <div className="space-y-1.5">
          <label className={LABEL}>Project</label>
          <select
            value={projectId}
            aria-label="Project"
            onChange={(e) => setProjectId(e.target.value)}
            className={FIELD}
          >
            <option value="">Auto — use the client’s project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">
              Leave on Auto and the client’s project is used, or created for them.
            </p>
            <button
              type="button"
              onClick={() => setShowNewProjectModal(true)}
              className="shrink-0 text-xs font-semibold text-primary hover:underline"
            >
              + New Project
            </button>
          </div>
        </div>

        {/* Client column – unchanged */}
        <div className="space-y-1.5">
          <label className={LABEL}>Client</label>
          {selectedProject?.clientId ? (
            <div className="flex h-[38px] items-center rounded-lg border border-input bg-muted px-3 text-sm font-medium text-foreground">
              {clients.find((c) => c.id === selectedProject.clientId)?.name ?? "Auto-loaded from project"}
            </div>
          ) : (
            <>
              <select
                value={manualClientId}
                aria-label="Client"
                onChange={(e) => setManualClientId(e.target.value)}
                className={FIELD}
              >
                <option value="">No client</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowNewClientModal(true)}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  + New Client
                </button>
              </div>
            </>
          )}

          {!projectId && manualClientId && (
            <div className="space-y-1.5 pt-1">
              <label className={LABEL}>Property</label>
              <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)} aria-label="Property" className={FIELD}>
                <option value="">{clientProperties.length > 1 ? "Choose a property…" : "No property"}</option>
                {clientProperties.map((p) => (
                  <option key={p.id} value={p.id}>{p.nickname || formatPropertyAddress(p)}</option>
                ))}
              </select>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  The estimate goes to the job for this house, or a new job is created for it.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewPropertyModal(true)}
                  className="shrink-0 text-xs font-semibold text-primary hover:underline"
                >
                  + New Property
                </button>
              </div>
            </div>
          )}

          {projectId && pickedProjectProperty && (
            <p className="text-[11px] text-muted-foreground">Property: {formatPropertyAddress(pickedProjectProperty)}</p>
          )}
        </div>
      </div>

      {typeLocked && (
        <p className="mt-1 text-[10px] text-muted-foreground">
          Locked — has {estimateType === "roofing" ? "roof areas" : "line items"}
        </p>
      )}
    </div>
  </Section>
    </>
  );
}


/** Title + scope overview, the document-layout template bar, the estimate
 * attachments, the roof-area editor (with its line items and photo
 * placeholder), and standard line items. Owns its photo collapse state. */
interface ScopeTemplatesProps {
  layout: "classic" | "steps" | "document";
  estimateType: EstimateType;
  roofAreasRef: RefObject<RoofingAreasEditorV2Ref | null>;
  savedAreaTemplates: RoofingAreaTemplate[];
}

function ScopeTemplates({ layout, estimateType, roofAreasRef, savedAreaTemplates }: ScopeTemplatesProps) {
  return (
    <>
      {layout === "document" && estimateType === "roofing" && (
        <div className="col-span-full flex items-center gap-2 lg:col-span-2">
          <button
            type="button"
            onClick={() => roofAreasRef.current?.addEmergencyArea()}
            className={buttonClass("secondary", "h-11 shrink-0 lg:h-8")}
          >
            + {EMERGENCY_ROOF_AREA_TEMPLATE.label}
          </button>
          {savedAreaTemplates.length > 0 && (
            <select
              value=""
              aria-label="Load a saved template"
              onChange={(e) => {
                const t = savedAreaTemplates.find((x) => x.id === e.target.value);
                if (t) roofAreasRef.current?.addFromTemplate(t);
              }}
              className="h-11 min-w-0 flex-1 truncate lg:h-[34px] rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 text-[13px] text-[var(--doc-ink)]"
            >
              <option value="">Load a saved template…</option>
              {savedAreaTemplates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          )}
        </div>
      )}
    </>
  );
}


interface ScopeSectionProps {
  layout: "classic" | "steps" | "document";
  estimateType: EstimateType;
  estimate: Estimate | undefined;
  companyId: string;
  showStep: (n: number) => boolean;
  roofAreasRef: RefObject<RoofingAreasEditorV2Ref | null>;
  roofingAreas: RoofingArea[];
  setRoofingAreas: (next: AreasUpdate) => void;
  areaLineItems: Record<string, DraftAreaLineItem[]>;
  setAreaLineItems: (next: AreaLineItemsUpdate) => void;
  lineItems: DraftLineItem[];
  setLineItems: (items: DraftLineItem[]) => void;
  estimatePhotos: { before: EstimatePhoto[]; after: EstimatePhoto[] };
  setEstimatePhotos: Dispatch<SetStateAction<{ before: EstimatePhoto[]; after: EstimatePhoto[] }>>;
  refreshRoofingTotals: () => Promise<void>;
  title: string;
  description: string;
  setTitle: (value: string) => void;
  setDescription: (value: string) => void;
  areaFocused: boolean;
  setAreaFocused: (value: boolean) => void;
  focusBlockRef: RefObject<HTMLDivElement | null>;
}

function ScopeSection({
  layout, estimateType, estimate, companyId, showStep, roofAreasRef, roofingAreas, setRoofingAreas,
  areaLineItems, setAreaLineItems, lineItems, setLineItems, estimatePhotos, setEstimatePhotos,
  refreshRoofingTotals, title, description, setTitle, setDescription, areaFocused, setAreaFocused, focusBlockRef,
}: ScopeSectionProps) {
  // Photos start collapsed when there are none, and open once any exist
  // (they load after mount for an existing estimate).
  const photoCount = estimatePhotos.before.length + estimatePhotos.after.length;
  const [photosOpen, setPhotosOpen] = useState(photoCount > 0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (photoCount > 0) setPhotosOpen(true);
  }, [photoCount]);
  const { roofingAreaService, estimatePhotoService } = useServices();

  // Title + scope overview, shared by the Area details card (roofing) and a
  // standalone card (standard estimates, which have no Area details card).
  const focusHandlers = {
    onFocus: (e: React.FocusEvent<HTMLDivElement>) => {
      if (areaFocused) return;
      setAreaFocused(true);
      e.currentTarget.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== "Escape") return;
      (document.activeElement as HTMLElement | null)?.blur();
      setAreaFocused(false);
    },
  };
  // Read the ref only when the user clicks, never during render.
  const addRoofLineItem = useCallback((areaId: string, kind: "material" | "labor") => {
    roofAreasRef.current?.addLineItem(areaId, kind);
  }, [roofAreasRef]);
  const generalAreaId = roofingAreas.find((a) => a.areaName === GENERAL_AREA_NAME)?.id;
  // Left rail that marks the block being edited.

  return (
    <>
      {/* ---------- 5. ATTACHMENTS (estimate-level) ----------
          Retitled from a bare "Photos": the roof-area cards below have
          their OWN photo uploads, and two identically-labelled sections
          on one page is exactly why the per-area one was unfindable. */}
{showStep(2) && estimate && (
  <Section
    icon={Camera}
    title={estimateType === "roofing" ? "Other job photos" : "Estimate Photos"}
    hint={estimateType === "roofing" ? "Not tied to a roof area" : "Apply to the whole estimate"}
    accent
    headerRight={
      <button
        type="button"
        onClick={() => setPhotosOpen(!photosOpen)}
        aria-expanded={photosOpen}
        className="min-h-11 px-1 text-xs font-medium text-[var(--doc-accent-strong)] hover:underline lg:min-h-0"
      >
        {photosOpen ? "Hide" : photoCount > 0 ? `Show ${photoCount}` : "Show"}
      </button>
    }
  >
    {/* Collapsible content – the photo editor */}
    <div
      className={`overflow-hidden transition-all duration-200 ease-in-out ${
        photosOpen ? "max-h-[2000px] opacity-100" : "max-h-0 opacity-0"
      }`}
    >
      <EstimatePhotosEditor
        estimateId={estimate.id}
        photos={estimatePhotos}
        onChange={setEstimatePhotos}
        onDelete={async (photoId) => {
          try {
            await estimatePhotoService.softDelete(photoId);
            setEstimatePhotos((prev) => ({
              before: prev.before.filter((p) => p.id !== photoId),
              after: prev.after.filter((p) => p.id !== photoId),
            }));
          } catch (err) {
            console.error("Error deleting photo:", err);
            throw err;
          }
        }}
        onPhotoUpload={(photo) => {
          setEstimatePhotos((prev) => {
            const type = photo.photoType;
            return {
              ...prev,
              [type]: [...prev[type], photo],
            };
          });
        }}
      />
    </div>
  </Section>
)}

{showStep(2) && estimateType === "roofing" && (
  <>
      {ROOFING_LINE_ITEMS_ENABLED && layout === "document" && estimateType === "roofing" && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!generalAreaId} onClick={() => generalAreaId && addRoofLineItem(generalAreaId, "material")} className={buttonClass("secondary", "h-11 lg:h-8")}>
            + Add item
          </button>
          <button type="button" disabled={!generalAreaId} onClick={() => generalAreaId && addRoofLineItem(generalAreaId, "labor")} className={buttonClass("secondary", "h-11 lg:h-8")}>
            + Add labor
          </button>
        </div>
      )}

    <div ref={focusBlockRef} {...focusHandlers} className={layout !== "document" ? "contents" : estimateType === "roofing" ? "relative z-30" : "hidden"}>
    {/* Roof areas sit directly in the Scope step (no extra collapsible wrapper). */}
    <div className={layout === "document" ? (estimateType === "roofing" ? "" : "hidden") : "contents"}>
    {companyId ? (
      <RoofingAreasEditorV2
        ref={roofAreasRef}
        variant={layout === "document" ? "document" : "default"}
        areaLineItems={areaLineItems}
        onLineItemsChange={(areaId, items) => setAreaLineItems((prev) => ({ ...prev, [areaId]: items }))}
        // Empty until the estimate itself is first created — every
        // drafted area's own estimateId is patched to the real one at
        // that point (see performSubmit's saveAll(createdEstimate.id)
        // call below), so areas/photos/repair-item detail can all be
        // entered up front instead of waiting on "create the estimate
        // first." Photo upload is the one thing that still can't
        // happen pre-creation (a photo needs a real, saved area row to
        // attach to) — the upload button itself explains that inline
        // rather than the whole section being blocked.
        estimateId={estimate?.id ?? ""}
        companyId={companyId}
        areas={roofingAreas}
        onChange={setRoofingAreas}
        onSave={async (area) => {
          try {
            const areaWithCompany = { ...area, companyId: companyId };
            let saved: RoofingArea;
            if (area.id && area.companyId) {
              saved = await roofingAreaService.update(area.id, areaWithCompany);
            } else {
              saved = await roofingAreaService.create(areaWithCompany);
            }
            setRoofingAreas((prev) => prev.map((a) => (a.id === area.id ? saved : a)));
            return saved;
          } catch (err) {
            console.error("Error saving roofing area:", err instanceof Error ? err.message : JSON.stringify(err));
            throw err;
          }
        }}
        onDelete={async (areaId) => {
          try {
            await roofingAreaService.softDelete(areaId, "Deleted by user");
            await refreshRoofingTotals();
          } catch (err) {
            console.error("Error deleting roofing area:", err);
            throw err;
          }
        }}
        onAreaLineItemsSaved={refreshRoofingTotals}
      />
    ) : (
      <p className="text-sm text-muted-foreground">Loading company details…</p>
    )}
    </div>
    </div>

  </>
)}

      {/* Gated on estimateType, NOT on the roofV2 route prop.
          Previously `!roofV2`, which meant a ROOFING estimate opened
          via /estimates/[id]/edit still rendered this editor — its rows
          save to estimate_items, which contribute nothing to a roofing
          estimate's total (that comes from roof areas). A user edited a
          line from $10 to $9, saw it save, and the total never moved.
          EstimateService now refuses such a write outright; this stops
          the UI offering it in the first place. */}
      {layout === "document" && estimateType !== "roofing" ? (
        <div ref={focusBlockRef} {...focusHandlers} className="relative z-30 space-y-3">
          {showStep(2) && (
            <Section icon={ListChecks} title="Line items">
              <div className="[&_.bg-background]:bg-[var(--doc-surface)]! [&_.text-foreground]:text-[var(--doc-ink)]! [&_.text-muted-foreground]:text-[var(--doc-muted)]!"><LineItemEditor items={lineItems} onChange={setLineItems} light /></div>
            </Section>
          )}
        </div>
      ) : (
        showStep(2) && estimateType !== "roofing" && (
          <Section icon={ListChecks} title="Line items">
            <div className="[&_.bg-background]:bg-[var(--doc-surface)]! [&_.text-foreground]:text-[var(--doc-ink)]! [&_.text-muted-foreground]:text-[var(--doc-muted)]!"><LineItemEditor items={lineItems} onChange={setLineItems} light /></div>
          </Section>
        )
      )}
    </>
  );
}


/** One numbered step of the document-layout form. On phones it is one slide
 * in the SlideTrack; from lg up the steps stack in the left column. */
function StepCard({ n, title, errors = 0, className = "", children }: { n: number; title: string; errors?: number; className?: string; children: ReactNode }) {
  return (
    <section id={`estimate-step-${n}`} className={`scroll-mt-4 rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-4 lg:p-5 ${className}`}>
      <header className="mb-3 flex items-center gap-2.5">
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--doc-accent-tint)] text-[11px] font-bold text-[var(--doc-accent-strong)]">{n}</span>
        <h2 className="font-[family-name:var(--font-doc-display)] text-[15px] font-semibold text-[var(--doc-ink)]">{title}</h2>
        {errors > 0 && <span className="ml-auto text-[11px] font-semibold text-[var(--doc-danger)]">{errors} to fix</span>}
      </header>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/** Estimate type switch. Lives in step 2 because it decides what step 3 holds. */
function EstimateTypeToggle({ estimateType, setEstimateType, typeLocked }: { estimateType: EstimateType; setEstimateType: (value: EstimateType) => void; typeLocked: boolean }) {
  return (
    <div role="radiogroup" aria-label="Estimate type" className="inline-flex gap-0.5 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-tint)] p-0.5 text-[13px]">
      {(["roofing", "standard"] as const).map((t) => {
        const active = estimateType === t;
        return (
          <label
            key={t}
            className={`flex h-10 cursor-pointer items-center rounded-md px-3 lg:h-8 transition-colors focus-within:ring-[3px] focus-within:ring-[var(--doc-accent)]/25 ${
              active
                ? "bg-[var(--doc-accent)] font-medium text-white"
                : "text-[var(--doc-label)] hover:text-[var(--doc-ink)]"
            } ${typeLocked ? "cursor-not-allowed opacity-70" : ""}`}
          >
            <input type="radio" name="estimate-type" value={t} checked={active} disabled={typeLocked} onChange={() => setEstimateType(t)} className="sr-only" />
            {t === "roofing" ? "Roofing estimate" : "Standard estimate"}
          </label>
        );
      })}
    </div>
  );
}

/** Title and scope overview, shared by step 2. */
function TitleScopeFields({ title, description, setTitle, setDescription }: { title: string; description: string; setTitle: (value: string) => void; setDescription: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
        Title *
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="For example, Front slope repair" aria-label="Title" className={DOC_COMPACT_CONTROL} />
        <FieldError field="title" />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
        Scope overview, shown on the PDF
        <textarea ref={(el) => autoResizeTextarea(el)} value={description} onChange={(e) => { setDescription(e.target.value); autoResizeTextarea(e.target); }} rows={2} placeholder="Describe the work in a sentence or two" aria-label="Scope" className="resize-none overflow-hidden rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2.5 py-1.5 text-[13px] text-[var(--doc-ink)] focus:border-[var(--doc-accent-strong)] focus:outline-none" />
      </label>
    </div>
  );
}

/**
 * Mobile swipe track for the document layout. Sections sit side by side on
 * phones with position dots above them. Every slide stays mounted, so
 * swiping only moves the view and can't drop draft state. From lg up the
 * track is `display: contents`, so the sections sit in the form's own grid
 * exactly as before. When `enabled` is false it renders its children as-is.
 */
export interface SlideTrackHandle {
  goTo: (index: number) => void;
}

const SlideTrack = forwardRef<SlideTrackHandle, { enabled: boolean; labels: string[]; errorIndices?: number[]; children: ReactNode }>(
  function SlideTrack({ enabled, labels, errorIndices = [], children }, ref) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const el = trackRef.current;
    if (!el || !enabled) return;
    const onScroll = () => {
      const width = el.clientWidth || 1;
      setActive(Math.min(labels.length - 1, Math.max(0, Math.round(el.scrollLeft / width))));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [enabled, labels.length]);

  const goTo = (index: number) => {
    const el = trackRef.current;
    const target = Math.min(labels.length - 1, Math.max(0, index));
    setActive(target);
    // Instant jump: buttons and dots should respond at once; swiping stays native.
    el?.scrollTo({ left: target * (el.clientWidth || 0), behavior: "instant" });
  };
  useImperativeHandle(ref, () => ({ goTo }));

  if (!enabled) return <>{children}</>;
  return (
    <>
      <nav aria-label="Estimate sections" className="mb-1.5 flex items-center gap-2 px-2 lg:hidden">
        <button
          type="button"
          aria-label="Previous section"
          disabled={active === 0}
          onClick={() => goTo(active - 1)}
          className="h-11 shrink-0 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-[13px] font-medium text-[var(--doc-ink)] disabled:opacity-40"
        >
          ‹ Prev
        </button>
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center">
          <span className="truncate text-[11px] font-semibold text-[var(--doc-muted)]" aria-live="polite">
            Step {active + 1} of {labels.length}: {labels[active]}
          </span>
          <div className="flex items-center">
            {labels.map((label, i) => {
              const hasError = errorIndices.includes(i);
              return (
              <button
                key={label}
                type="button"
                aria-label={hasError ? `Show ${label} (needs attention)` : `Show ${label}`}
                aria-current={active === i ? "true" : undefined}
                onClick={() => goTo(i)}
                className="flex h-6 min-h-6 items-center px-2"
              >
                <span className={`block h-1.5 rounded-full transition-all ${
                  active === i
                    ? hasError ? "w-5 bg-[var(--doc-danger)]" : "w-5 bg-[var(--doc-accent)]"
                    : hasError ? "w-1.5 bg-[var(--doc-danger)]" : "w-1.5 bg-[var(--doc-line)]"
                }`} />
              </button>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          aria-label="Next section"
          disabled={active === labels.length - 1}
          onClick={() => goTo(active + 1)}
          className="h-11 shrink-0 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-[13px] font-medium text-[var(--doc-ink)] disabled:opacity-40"
        >
          Next ›
        </button>
      </nav>
      <div
        ref={trackRef}
        className="flex max-lg:snap-x max-lg:snap-mandatory max-lg:overflow-x-auto max-lg:overscroll-x-contain max-lg:[&>*]:w-full max-lg:[&>*]:shrink-0 max-lg:[&>*]:snap-start max-lg:[&>.contents>*]:w-full max-lg:[&>.contents>*]:shrink-0 max-lg:[&>.contents>*]:snap-start lg:contents"
      >
        {children}
      </div>
    </>
  );
});

export function EstimateForm({
  estimate,
  lineItems: initialLineItems,
  roofV2 = false,
  basePath = "/estimates",
  layout = "classic",
}: {
  estimate?: Estimate;
  /** "steps" shows one part at a time; "classic" is the default. */
  layout?: "classic" | "steps" | "document";
  lineItems?: EstimateLineItem[];
  /**
   * Estimate Roof V2 only. When true: estimate type is locked to
   * "roofing" (no Standard/Roofing radio shown) and the per-area editor
   * is RoofingAreasEditorV2 (measurements/inspection/notes/line items)
   * instead of the V1 RoofingAreasEditor. Defaults to false so every
   * existing route using EstimateForm (/estimates/**) is byte-for-byte
   * unchanged.
   */
  roofV2?: boolean;
  /**
   * Base route this form redirects to after create/update. Defaults to
   * "/estimates" (existing behavior, unchanged for every current
   * caller). Estimate Roof V2 pages pass "/estimates-roof" so a newly
   * created roofing estimate lands on the V2 edit route instead of V1's.
   */
  basePath?: string;
}) {
  const router = useRouter();
  // This form serves both /new and /edit; only the latter hides the
  // mobile bottom nav, and the sticky bar's offset must match whichever
  // route it is on or it floats above (or under) the wrong thing.
  const navHidden = hidesMobileBottomNav(usePathname());
  const searchParams = useSearchParams();
  const { estimateService, invoiceService, paymentService, projectService, clientService, propertyService, roofingAreaService, roofingAreaTemplateService, estimatePhotoService, companyProfileService } = useServices();
  const { profile } = useAuth();

  // Collapsible sections — the form is long and dense, so let users hide what they don't need to see.
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [step, setStep] = useState(1);
  // Lets a failed Create jump the phone slide-track to the step that needs fixing.
  const slideRef = useRef<SlideTrackHandle>(null);
  // "Price it" on the field report opens the form at the lines to price.
  const openAtScope = searchParams.get("step") === "scope";
  useEffect(() => {
    if (!openAtScope) return;
    slideRef.current?.goTo(DOC_STEP_LABELS.indexOf("Scope"));
    if (window.innerWidth >= 1024) document.getElementById("estimate-step-3")?.scrollIntoView();
  }, [openAtScope]);
  const showStep = (n: number) => layout !== "steps" || step === n;
  const patchArea = (id: string, patch: Partial<RoofingArea>) =>
    setRoofingAreas((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  const removeAreaRow = (id: string) => setRoofingAreas((prev) => prev.filter((a) => a.id !== id));
  const seededRef = useRef(false);
  // Each roof area's line items as the editor shows them (document layout tables).
  const [roofScope, dispatchRoofScope] = useReducer(roofScopeReducer, undefined, createEmptyRoofScope);
  // Roof areas and their line items live in roofScope (lib/services/roofScopeDraft.ts).
  const roofingAreas = roofScope.areas;
  const areaLineItems = roofScope.areaLineItems;
  const setRoofingAreas = (next: AreasUpdate) => dispatchRoofScope({ type: "setAreas", update: toAreasUpdater(next) });
  const setAreaLineItems = (next: AreaLineItemsUpdate) => dispatchRoofScope({ type: "setAreaLineItems", update: toAreaLineItemsUpdater(next) });
  // Saved roof-area templates for the top-of-form dropdown (document layout only).
  const [savedAreaTemplates, setSavedAreaTemplates] = useState<RoofingAreaTemplate[]>([]);
  useEffect(() => {
    if (layout !== "document" || !profile?.companyId) return;
    roofingAreaTemplateService
      .listForCompany(profile.companyId)
      .then(setSavedAreaTemplates)
      .catch(() => setSavedAreaTemplates([]));
  }, [layout, profile?.companyId, roofingAreaTemplateService]);
  // A named row (the "General items" catch-all) is never added twice, even
  // when it arrives in the same batch as a restored draft.
  const addAreaRow = (name?: string) =>
    setRoofingAreas((prev) => (name && prev.some((a) => a.areaName === name) ? prev : [
      ...prev,
      {
        id: crypto.randomUUID(),
        estimateId: estimate?.id ?? "",
        areaName: name ?? `Area ${prev.length + 1}`,
        sequenceNumber: prev.length,
        scopeItems: "",
        areaTotal: 0,
        quantity: 1,
        quantityUnit: "EA",
        defect: null,
        location: null,
        correctiveAction: null,
        materialsIncluded: null,
        materialCost: 0,
        laborCost: 0,
        tax: 0,
        estimatedRepairCost: 0,
      } as unknown as RoofingArea,
    ]));

  const [projects, setProjects] = useState<Project[]>([]);
  // Every job, title, terms, profile and pricing field lives in one draft
  // (lib/services/estimateDraft.ts). The names below are read-only aliases
  // and setters so the JSX underneath keeps its existing shape.
  const [draft, dispatch] = useReducer(
    estimateDraftReducer,
    undefined,
    () => draftFromEstimate(estimate, { roofV2, urlProjectId: searchParams.get("projectId") ?? "", lineItems: initialLineItems })
  );
  const { projectId, propertyId, title, description, estimateType, termsTemplate, profileId, markupPercent, discount, taxRate, depositAmount } = draft;
  const manualClientId = draft.clientId;

  // The id a new estimate is saved under, chosen here so a save whose reply was
  // lost can be looked up instead of saved again.
  const [firstNewId] = useState(() => crypto.randomUUID() as string);
  const newIdRef = useRef(firstNewId);
  const saveTriedRef = useRef(false);
  // Set once the new estimate exists in the database.
  const createdRef = useRef<{ id: string; projectId: string; propertyId: string | null } | null>(null);
  const [partlySaved, setPartlySaved] = useState(false);

  // Autosave for new estimates. Restore runs once on mount; saving waits
  // until that restore has been applied, so an empty first render never
  // overwrites a saved draft.
  const [draftReady, setDraftReady] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  useEffect(() => {
    if (estimate) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraftReady(true);
      return;
    }
    const saved = readSavedDraft();
    if (saved && (!isBlankDraft(saved.draft) || saved.roofScope.areas.length > 0)) {
      dispatch({ type: "restoreDraft", draft: saved.draft });
      dispatchRoofScope({ type: "setAreas", update: () => saved.roofScope.areas });
      dispatchRoofScope({ type: "setAreaLineItems", update: () => saved.roofScope.areaLineItems });
      if (saved.saveId) {
        newIdRef.current = saved.saveId;
        saveTriedRef.current = true;
      }
      setDraftRestored(true);
    }
    setDraftReady(true);
    // Runs once on mount; `estimate` is fixed for this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // Once the estimate is saved, a leftover draft would only create it twice.
    if (!draftReady || estimate || createdRef.current) return;
    // An empty draft is not worth keeping; clearing it stops a blank
    // "restored" notice on the next visit.
    const roofScopeToSave: SavedRoofScope = { areas: roofingAreas, areaLineItems };
    if (isBlankDraft(draft) && roofingAreas.length === 0) clearSavedDraft();
    else writeSavedDraft(draft, roofScopeToSave, saveTriedRef.current ? newIdRef.current : undefined);
  }, [draftReady, draft, roofingAreas, areaLineItems, estimate]);
  function discardSavedDraft() {
    clearSavedDraft();
    dispatch({
      type: "restoreDraft",
      draft: draftFromEstimate(undefined, { roofV2, urlProjectId: searchParams.get("projectId") ?? "" }),
    });
    // Roof areas live outside the draft; left behind, they would carry one
    // customer's scope and price into the next estimate.
    dispatchRoofScope({ type: "setAreas", update: () => [] });
    dispatchRoofScope({ type: "setAreaLineItems", update: () => ({}) });
    seededRef.current = false;
    newIdRef.current = crypto.randomUUID();
    saveTriedRef.current = false;
    createdRef.current = null;
    setPartlySaved(false);
    setDraftRestored(false);
  }
  /** The project's client is the estimate's client, so the two fields always
   * agree. Going back to Auto keeps the client that was on screen. */
  const selectProject = (project: Project | undefined) => {
    const clientId = (project ?? selectedProject)?.clientId;
    if (clientId) dispatch({ type: "setClient", clientId });
    dispatch({ type: "setProject", projectId: project?.id ?? "" });
  };
  const setProjectId = (value: string) => selectProject(projects.find((p) => p.id === value));
  /** A project belonging to another client can't stay picked. */
  const setManualClientId = (value: string) => {
    dispatch({ type: "setClient", clientId: value });
    if (selectedProject?.clientId && selectedProject.clientId !== value) dispatch({ type: "setProject", projectId: "" });
  };
  const setPropertyId = (value: string) => dispatch({ type: "setProperty", propertyId: value });
  // Set by chooseProperty when the pick has to wait for the property list
  // to reload (the project went back to Auto); the list effect selects it.
  const pendingPropertyRef = useRef<string | null>(null);
  const setTitle = (value: string) => dispatch({ type: "setTitle", value });
  const setDescription = (value: string) => dispatch({ type: "setDescription", value });
  const setEstimateType = (value: EstimateType) => dispatch({ type: "setEstimateType", value });
  const setTermsTemplate = (value: EstimateTermsTemplateKey) => dispatch({ type: "setTermsTemplate", value });
  const setProfileId = (value: string) => dispatch({ type: "setProfile", profileId: value });
  const setMarkupPercent = (value: number) => dispatch({ type: "setMarkupPercent", value });
  const setDiscount = (value: number) => dispatch({ type: "setDiscount", value });
  const setTaxRate = (value: number) => dispatch({ type: "setTaxRate", value });
  const setDepositAmount = (value: number) => dispatch({ type: "setDeposit", value });
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  // Only consulted when the selected project has no client of its own
  // (see selectedProject.clientId branch below) — a project WITH a
  // client keeps the existing auto-loaded, read-only behavior
  // unchanged; this is purely the fallback picker for a client-less
  // project, saved as the ESTIMATE's own clientId (estimates already
  // carry clientId independently of their project — see handleSubmit).
  const [showNewClientModal, setShowNewClientModal] = useState(false);
  // Property for an estimate that is on Auto (no project picked). Lists the
  // chosen client's properties; the choice decides which job the estimate
  // goes to, so an estimate for one house never lands on another house's job.
  const [clientProperties, setClientProperties] = useState<Property[]>([]);
  const [showNewPropertyModal, setShowNewPropertyModal] = useState(false);
  const [propertyLoadError, setPropertyLoadError] = useState<string | null>(null);
  // Read-only label when a project is picked and that project has a property.
  const [pickedProjectProperty, setPickedProjectProperty] = useState<Property | null>(null);
  // True while focus is inside the Title / Scope / Area block; the other
  // document sections dim so the block being edited stands out.
  const [areaFocused, setAreaFocused] = useState(false);
  const focusBlockRef = useRef<HTMLDivElement>(null);
  // Clicking anywhere outside the block ends the focus, including plain
  // background that never takes focus (focus-based checks miss those).
  useEffect(() => {
    if (!areaFocused) return;
    const onPointerDown = (e: PointerEvent) => {
      if (focusBlockRef.current && !focusBlockRef.current.contains(e.target as Node)) setAreaFocused(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [areaFocused]);
  // A ref (not just the onChange resize) so the "Load Emergency
  // Response Template" button below — which sets this via
  // setDescription programmatically, not through the textarea's own
  // onChange — also resizes the box instead of leaving it at whatever
  // size it was before the template filled it in.
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    autoResizeTextarea(descriptionRef.current);
  }, [description]);
  // A textarea on a hidden carousel slide measures 0px, so re-fit every
  // textarea in the form when the visible step changes.
  useEffect(() => {
    document.querySelectorAll<HTMLTextAreaElement>("form textarea").forEach((el) => autoResizeTextarea(el));
  }, [step, layout]);
  // estimateType, termsTemplate and profileId come from the draft above.
  // Terms are frozen onto the estimate at save (only the KEY is persisted).
  /** Which customer-facing brand this estimate presents as (PDF/email/
   * portal) — see CompanyProfileService. Empty string = the company's
   * own default identity (profileId: null), exactly today's behavior
   * for any estimate that never touches this field. */
  const [profiles, setProfiles] = useState<CompanyProfile[]>([]);
  const [showProfileModal, setShowProfileModal] = useState(false);
  // Line rows live in the draft. The editor hands back plain rows, so any
  // new row gets an id here; existing rows keep the id they already have.
  const lineItems = draft.lineItems;
  const setLineItems = (items: DraftLineItem[]) =>
    dispatch({
      type: "replaceLineItems",
      items: items.map((li) => ({ ...li, id: (li as { id?: string }).id ?? crypto.randomUUID() })),
    });

  // A new document-style estimate starts with the general area that holds non-roof items.
  useEffect(() => {
    if (layout !== "document" || estimate || estimateType !== "roofing" || seededRef.current) return;
    seededRef.current = true;
    if (!roofingAreas.some((a) => a.areaName === GENERAL_AREA_NAME)) addAreaRow(GENERAL_AREA_NAME);
  }, [layout, estimate, estimateType, roofingAreas.length]);
  const { ask, dialog } = useConfirmDialog();
  // Unsaved edits to an EXISTING estimate (a new one autosaves). Data that
  // loads after mount also changes the draft, so changes only count once the
  // user has touched the form.
  const touchedRef = useRef(false);
  const editedRef = useRef(false);
  useEffect(() => {
    if (estimate && touchedRef.current) editedRef.current = true;
  }, [estimate, draft, roofScope]);
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (editedRef.current) e.preventDefault(); };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);
  async function leaveForm(go: () => void) {
    if (editedRef.current) {
      const ok = await ask({
        title: "Leave without saving?",
        message: "Your changes to this estimate will be lost.",
        confirmLabel: "Leave",
        destructive: true,
      });
      if (ok === null) return;
      editedRef.current = false;
    }
    go();
  }
  const [estimatePhotos, setEstimatePhotos] = useState<{ before: EstimatePhoto[]; after: EstimatePhoto[] }>({ before: [], after: [] });
  /** Lets "Save changes" persist roof areas too — the per-area
   * "Save Area" button is gone, so this form is now the ONLY way area
   * edits reach the database. */
  const roofAreasRef = useRef<RoofingAreasEditorV2Ref>(null);
  const [saving, setSaving] = useState(false);
  // "Who goes and when": field agents, crew, dates, job details (document layout).
  const scheduleRef = useRef<FieldScheduleSectionRef>(null);
  const [assignedNames, setAssignedNames] = useState<string[]>([]);
  const [quoteNote, setQuoteNote] = useState<string | null>(null);
  /** Quick quote's "Add to estimate": roof estimates get the general area, standard ones the line items. */
  const addQuoteLines = (lines: QuoteLine[]) => {
    setQuoteNote(null);
    if (estimateType === "roofing") {
      const general = roofingAreas.find((a) => a.areaName === GENERAL_AREA_NAME);
      if (!general || !roofAreasRef.current?.appendLineItems(general.id, lines)) {
        setQuoteNote("Couldn't find the general items area to add these to. Add one under Scope, then try again.");
      }
      return;
    }
    setLineItems([...lineItems, ...lines.map((l) => ({ ...l, groupName: null }))]);
  };
  const [error, setError] = useState<string | null>(null);
  // A save error (e.g. "Discount cannot exceed...") should not stay on screen
  // after the user has changed the numbers it refers to.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setError(null); }, [markupPercent, discount, taxRate]);
  // Inline validation: messages show after the first Create/Save attempt,
  // then follow the draft live so each one clears once it is fixed.
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  // Roofing estimates' subtotal/total are derived from every roof
  // area's line items (see EstimateService.recalculateTotal /
  // writeRecalculatedTotals' estimate_type branch) rather than the
  // `lineItems` state above, which stays empty/unused for roofing
  // estimates. Populated on load and refreshed after every area/line-
  // item mutation via refreshRoofingTotals() below — never computed
  // independently here.
  const [roofingTotals, setRoofingTotals] = useState<{ subtotal: number; total: number } | null>(null);

  useEffect(() => {
    if (!profile?.companyId) return;
    projectService.list({ companyId: profile.companyId }).then(setProjects);
  }, [projectService, profile?.companyId]);

  // Every property of the company, only to label Project options with their
  // property. Additive: a failed load just leaves the plain names.
  const [allProperties, setAllProperties] = useState<Property[]>([]);
  useEffect(() => {
    if (!profile?.companyId) return;
    propertyService.list({ companyId: profile.companyId }).then(setAllProperties).catch(() => setAllProperties([]));
  }, [propertyService, profile?.companyId]);
  const projectLabel = (project: Project) => {
    const prop = project.propertyId
      ? (allProperties.find((x) => x.id === project.propertyId) ?? clientProperties.find((x) => x.id === project.propertyId))
      : undefined;
    const where = prop ? (prop.nickname || prop.street || formatPropertyAddress(prop)) : "";
    return where ? `${project.name} · ${where}` : project.name;
  };

  useEffect(() => {
    if (!profile?.companyId) return;
    clientService.list({ companyId: profile.companyId }).then(setClients);
  }, [clientService, profile?.companyId]);

  // Whose properties to list. On Auto: the chosen client. With a project
  // picked (new or editing): that project's client. A project can be done
  // at several of the client's properties, so each estimate picks its own.
  const propertyListClientId = projectId
    ? (projects.find((p) => p.id === projectId)?.clientId ?? "")
    : manualClientId;
  // Editing: the estimate's saved property, applied once the list loads.
  const initialPropertyRef = useRef<string | null>(estimate?.propertyId ?? null);
  // Auto path (no project picked): list the chosen client's properties.
  // One property is picked for the office; several means the office must choose.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPropertyLoadError(null);
    if (!profile?.companyId || !propertyListClientId) {
      setClientProperties([]);
      setPropertyId("");
      return;
    }
    propertyService
      .list({ companyId: profile.companyId, clientId: propertyListClientId })
      .then((list) => {
        setClientProperties(list);
        // A property waiting for this reload: the saved one when editing,
        // or one just added in the New Property form.
        const wanted = pendingPropertyRef.current ?? initialPropertyRef.current;
        pendingPropertyRef.current = null;
        initialPropertyRef.current = null;
        if (wanted && list.some((p) => p.id === wanted)) setPropertyId(wanted);
        // With a project picked and nothing chosen yet: the project's property.
        else if (projectId) setPropertyId("");
        else setPropertyId(list.length === 1 ? list[0].id : "");
      })
      .catch((err) => {
        // Properties are additive: without them the estimate saves as before.
        // Say so, rather than showing an empty list as "no properties".
        console.error("Failed to load client properties", err);
        setClientProperties([]);
        setPropertyId("");
        setPropertyLoadError("Couldn’t load this client’s properties. Reload to try again.");
      });
  }, [propertyService, profile?.companyId, projectId, propertyListClientId]);

  // A picked project's property, shown read-only on the form.
  const pickedProjectPropertyId = projects.find((p) => p.id === projectId)?.propertyId ?? null;
  useEffect(() => {
    if (!pickedProjectPropertyId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPickedProjectProperty(null);
      return;
    }
    propertyService
      .getById(pickedProjectPropertyId, true)
      .then(setPickedProjectProperty)
      .catch(() => setPickedProjectProperty(null));
  }, [propertyService, pickedProjectPropertyId]);

  useEffect(() => {
    if (!profile?.companyId) return;
    companyProfileService.listForCompany(profile.companyId).then(setProfiles);
  }, [companyProfileService, profile?.companyId]);

  useEffect(() => {
    if (!estimate || estimateType !== "roofing") return;
    roofingAreaService.listForEstimate(estimate.id).then(setRoofingAreas);
  }, [estimate, estimateType, roofingAreaService]);

  /** "New Estimate" from /roof-templates lands here with ?templateId=
   * (a saved roofing_area_templates row) or ?templateKey= (the built-in
   * EMERGENCY_ROOF_AREA_TEMPLATE preset) — prefill a first area from it
   * so the technician doesn't have to add-area-then-load-template as a
   * second step. Only for a brand-new roofing estimate with no areas
   * yet; never overwrites an existing draft's areas. */
  useEffect(() => {
    if (estimate || estimateType !== "roofing" || roofingAreas.length > 0) return;
    const templateKey = searchParams.get("templateKey");
    if (templateKey && templateKey === EMERGENCY_ROOF_AREA_TEMPLATE.key) {
      const t = EMERGENCY_ROOF_AREA_TEMPLATE;
      setRoofingAreas([
        {
          id: crypto.randomUUID(),
          estimateId: "",
          companyId: "",
          areaName: t.areaName,
          sequenceNumber: 0,
          scopeItems: t.scopeItems,
          areaTotal: 0,
          measurements: "",
          inspectionNotes: "",
          notes: "",
          quantity: t.quantity,
          quantityUnit: t.quantityUnit,
          defect: t.defect,
          location: t.location,
          correctiveAction: t.correctiveAction,
          materialsIncluded: t.materialsIncluded,
          materialCost: t.materialCost,
          laborCost: t.laborCost,
          tax: 0,
          estimatedRepairCost: calculateAreaRepairCost(t.materialCost, t.laborCost),
        } as RoofingArea,
      ]);
      return;
    }
    const templateId = searchParams.get("templateId");
    if (!templateId || !profile?.companyId) return;
    roofingAreaTemplateService.listForCompany(profile.companyId).then((templates) => {
      const t = templates.find((tpl) => tpl.id === templateId);
      if (!t) return;
      setRoofingAreas([
        {
          id: crypto.randomUUID(),
          estimateId: "",
          companyId: "",
          areaName: t.areaName,
          sequenceNumber: 0,
          scopeItems: t.scopeItems,
          areaTotal: 0,
          measurements: "",
          inspectionNotes: "",
          notes: "",
          quantity: t.quantity,
          quantityUnit: t.quantityUnit,
          defect: t.defect,
          location: t.location,
          correctiveAction: t.correctiveAction,
          materialsIncluded: t.materialsIncluded,
          materialCost: t.materialCost,
          laborCost: t.laborCost,
          tax: 0,
          estimatedRepairCost: calculateAreaRepairCost(t.materialCost, t.laborCost),
        } as RoofingArea,
      ]);
    });
  }, [estimate, estimateType, roofingAreas.length, searchParams, profile?.companyId, roofingAreaTemplateService]);

  // Seeds the preview from the persisted figures for ANY roofing
  // estimate (refreshRoofingTotals keeps it live after each area save).
  useEffect(() => {
    if (!estimate || estimateType !== "roofing") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRoofingTotals({ subtotal: estimate.subtotal, total: estimate.total });
  }, [estimate, estimateType]);

  async function refreshRoofingTotals() {
    if (!estimate) return;
    try {
      const updated = await estimateService.recalculateTotal(estimate.id);
      setRoofingTotals({ subtotal: updated.subtotal, total: updated.total });
    } catch (err) {
      console.error("Failed to recalculate roofing estimate totals:", err);
    }
  }

  useEffect(() => {
    if (!estimate) return;
    estimatePhotoService.getForEstimate(estimate.id).then(setEstimatePhotos);
  }, [estimate, estimatePhotoService]);

  // Scope already recorded? Then the type is fixed — same rule
  // EstimateService.update enforces, surfaced early.
  const typeLocked = partlySaved || (!!estimate && (lineItems.length > 0 || roofingAreas.length > 0));

  const selectedProject = projects.find((p) => p.id === projectId);
  const effectiveClientId = selectedProject?.clientId ?? manualClientId;

  /** Property dropdown change (and a property just added in the modal).
   * The project stays as picked: the property is the estimate's own. */
  function chooseProperty(value: string) {
    setPropertyId(value);
  }
  // Roofing estimates: SUBTOTAL comes from the backend (roofingTotals,
  // refreshed after every area/line-item mutation via
  // refreshRoofingTotals) since it's derived from roofing area line
  // items, not the `lineItems` state. Standard estimates: computed
  // locally via the same calculateSubtotal EstimateService itself uses.
  //
  // TOTAL must NEVER be taken from roofingTotals.total — that figure
  // was computed server-side from whatever markup/discount/taxRate
  // were STORED at the time of the last area save, not the values
  // currently typed into the form below. Previously this used
  // roofingTotals.total directly for roofing estimates, so editing Tax
  // Rate/Markup/Discount had no visible effect on the Total preview
  // until after a save — found live: "when i remove the tax rate, the
  // total doesn't update." Always recomputing from the live form state
  // via the same calculateDocumentTotal formula EstimateService uses
  // fixes this for both estimate types with one formula, not two.
  //
  // Gated on estimateType, NOT roofV2 — third instance of the same
  // root cause. On /estimates/[id]/edit (roofV2 false) a ROOFING
  // estimate fell through to summing `lineItems`, i.e. its dead
  // estimate_items rows, and previewed "Total: $9.00" against a real
  // total of $24.
  // Roofing subtotal from the live form state, so it moves as the user types.
  // Same rule as the server (getScopeLines): every area line item, plus each
  // area's repair cost (material + labor).
  // Standard line items (the lineItems state) are NOT part of a roofing
  // estimate. They stay in the draft only so switching back to Standard
  // keeps them; the server's roofing total (roofingScopeLines) ignores them
  // too, so counting them here made the preview add both estimate types.
  const roofingLiveSubtotal =
    roofingAreas.reduce(
      (sum, area) =>
        sum +
        (areaLineItems[area.id] ?? []).reduce((s, item) => s + item.quantity * item.unitPrice, 0) +
        calculateAreaRepairCost(area.materialCost ?? 0, area.laborCost ?? 0),
      0
    );
  // Every figure comes from calculateEstimate (financialCalculations.ts formulas).
  // The form's line items carry no id, so they are mapped only for the calculation.
  const calcDraft = {
    ...draft,
    roofingSubtotal: roofingLiveSubtotal,
  };
  // The save path takes rows without ids. A roofing estimate saves no
  // standard line items: anything typed under Standard before switching to
  // Roofing is left out, so it can't end up stored on the roofing estimate.
  const persistableLineItems = estimateType === "roofing" ? [] : lineItems.map(({ id: _id, ...row }) => row);
  const calc = calculateEstimate(calcDraft);
  const total = calc.total;
  const fieldErrors: Partial<Record<EstimateDraftField, string>> = showFieldErrors
    ? Object.fromEntries(
        validateEstimateDraft(calcDraft, { clientPropertyCount: clientProperties.length }).map((i) => [i.field, i.message])
      )
    : {};
  // What's still missing, surfaced at the Create button once a save has been
  // attempted, each tagged with the step it lives on (document layout).
  const errorEntries = Object.entries(fieldErrors) as Array<[EstimateDraftField, string]>;
  const errorStepIndices = Array.from(new Set(errorEntries.map(([field]) => DOC_FIELD_STEP[field])));

  // Read-only facts for the summary card (desktop sidebar) and the review dialog.
  const reviewClientName = clients.find((c) => c.id === (selectedProject?.clientId ?? manualClientId))?.name ?? "";
  const reviewProperty = clientProperties.find((p) => p.id === propertyId) ?? (projectId ? pickedProjectProperty : null) ?? null;
  const reviewPropertyLabel = reviewProperty
    ? [reviewProperty.nickname, reviewProperty.street, reviewProperty.city].filter(Boolean).join(", ")
    : "";
  const reviewItemCount = estimateType === "roofing" ? roofingAreas.length : lineItems.length;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // From the first attempt on, each problem shows beside its field.
    setShowFieldErrors(true);
    if (!profile?.companyId) return;
    // Same rules as before, now in one pure helper (validateEstimateDraft).
    // The property rule only fires with no project picked (new estimates, or
    // an existing one whose client was just changed).
    const issues = validateEstimateDraft(calcDraft, { clientPropertyCount: clientProperties.length });
    if (issues.length > 0) {
      // On phones each step is a separate slide, so an error on a step the
      // user can't see would make Create look like it did nothing. Take them
      // to the first step that needs fixing; the summary at the Create button
      // and the inline messages say exactly what's missing.
      const firstStep = Math.min(...issues.map((i) => DOC_FIELD_STEP[i.field]));
      if (layout === "document") slideRef.current?.goTo(firstStep);
      return;
    }
    // Checked before anything is saved: a row the database would refuse used to
    // leave the estimate saved without it.
    const rowsProblem = estimateType === "roofing" ? roofScopeProblem(roofScope) : lineRowsProblem(lineItems);
    if (rowsProblem) {
      setError(`Not saved yet. ${rowsProblem.charAt(0).toUpperCase()}${rowsProblem.slice(1)}`);
      if (layout === "document") slideRef.current?.goTo(2);
      return;
    }
    // Every save goes through the review dialog first: a read-only summary
    // of the estimate, plus the business profile choice when there is one.
    setError(null);
    setShowProfileModal(true);
  }

  // The estimate is saved by now, so a schedule problem is a note on the
  // estimate page, never a failed save.
  async function saveSchedule(estimateId: string, savedProjectId: string | null) {
    if (!scheduleRef.current) return;
    let note: string | null = null;
    try {
      note = await scheduleRef.current.save(estimateId, savedProjectId);
    } catch (err) {
      note = `Estimate saved, but who goes and when was not: ${err instanceof Error ? err.message : "unknown error"}`;
    }
    if (note) {
      try {
        const key = `estimate-notice:${estimateId}`;
        const earlier = sessionStorage.getItem(key);
        sessionStorage.setItem(key, earlier ? `${earlier} ${note}` : note);
      } catch { /* storage blocked: skip the note */ }
    }
  }

  /** The new estimate exists: from here the form finishes it, never adds another. */
  function markCreated(saved: Pick<Estimate, "id" | "projectId" | "propertyId">) {
    createdRef.current = { id: saved.id, projectId: saved.projectId, propertyId: saved.propertyId ?? null };
    clearSavedDraft();
  }
  async function findSavedEstimate(): Promise<boolean> {
    const saved = await estimateService.getById(newIdRef.current);
    if (saved) markCreated(saved);
    return !!saved;
  }

  async function performSubmit() {
    // Re-checked here (not just in handleSubmit) because this now runs
    // from the profile-confirmation modal's button too, a separate
    // call stack TypeScript can't narrow `profile` across.
    if (!profile?.companyId) {
      setError("Still loading your company details. Try again in a moment.");
      return;
    }
    if (!projectId && !manualClientId) {
      setError("Pick a client or a project before saving.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (estimate) {
        // The estimate's own property: null when it is the project's own
        // (or none), so the project's property shows, as for older estimates.
        const chosenPropertyId = propertyId || null;
        // No project: the client was changed (or Auto was picked), so the
        // estimate moves to a job of that client's, as a new estimate would.
        const editedClientId = selectedProject?.clientId ?? (manualClientId || null);
        let savedProject = selectedProject ?? null;
        if (!projectId && editedClientId) {
          const resolved = await resolveProjectForClient(
            projectService,
            {
              companyId: profile.companyId,
              clientId: editedClientId,
              clientName: clients.find((c) => c.id === editedClientId)?.name ?? "Client",
              property: clientProperties.find((p) => p.id === propertyId) ?? null,
              jobTitle: title.trim(),
            },
            estimateService
          );
          savedProject = resolved.project;
          // Kept so a retry after a failed save reuses this job.
          setProjects((prev) => (prev.some((p) => p.id === resolved.project.id) ? prev : [...prev, resolved.project]));
        }
        const savedProjectId = savedProject?.id ?? projectId;
        const editedPropertyId = chosenPropertyId && chosenPropertyId !== (savedProject?.propertyId ?? null) ? chosenPropertyId : null;
        await estimateService.update(estimate.id, {
          title: title.trim(),
          description: description || null,
          projectId: savedProjectId,
          clientId: editedClientId,
          // Only sent when it changes, so other edits save as before.
          ...(editedPropertyId !== (estimate.propertyId ?? null) ? { propertyId: editedPropertyId } : {}),
          markup: calc.markup,
          discount,
          taxRate,
          depositAmount,
          estimateType,
          termsTemplate,
          profileId: profileId || null,
        });
        // Roofing scope lives in roof areas — EstimateService rejects
        // this call for a roofing estimate, so don't make it.
        if (estimateType !== "roofing") {
          await estimateService.updateLineItems(estimate.id, persistableLineItems);
        } else {
          // Saves every roof area AND its line items. Throws on the
          // first failure, which the catch below surfaces — so a
          // partial save never navigates away looking successful.
          //
          // Deliberately NOT `?.` — an optional chain here silently
          // discards every area edit if the ref is ever unattached,
          // which is precisely what happened when this was first wired
          // up (the ref prop was missing, the call no-oped, and the
          // form redirected as though it had saved). Fail loudly.
          if (!roofAreasRef.current) {
            throw new Error("Roof area editor is not ready — please try again.");
          }
          await roofAreasRef.current.saveAll();
          // saveAll's own total refresh is fire-and-forget and swallows
          // errors; wait for the real figure before leaving the page (and
          // before a signed estimate's invoice sync reads it).
          await estimateService.recalculateTotal(estimate.id);
        }
        // The estimate's invoice follows the edit, signed or not, until a
        // payment is recorded. The estimate itself is already saved, so a
        // sync problem is reported on the estimate page rather than blocking
        // the save.
        let syncNotice: string | undefined;
        try {
          // Total changed on a signed estimate: the customer approves it on
          // their link first, and the invoice follows then.
          const after = await afterEstimateSave({ estimateService, invoiceService, paymentService }, estimate.id);
          syncNotice = after.message;
        } catch (err) {
          syncNotice = `Estimate saved, but its invoice was not updated: ${err instanceof Error ? err.message : "unknown error"}`;
        }
        if (syncNotice) {
          try { sessionStorage.setItem(`estimate-notice:${estimate.id}`, syncNotice); } catch { /* storage blocked: skip the note */ }
        }
        await saveSchedule(estimate.id, savedProjectId || null);
        editedRef.current = false;
        router.push(`${basePath}/${estimate.id}`);
      } else {
        // Roof areas are saved through the editor once the estimate exists;
        // check it is there BEFORE creating, so areas are never dropped.
        if (estimateType === "roofing" && roofingAreas.length > 0 && !roofAreasRef.current) {
          throw new Error("Roof area editor is not ready — please try again.");
        }
        const roofing = estimateType === "roofing";
        // An earlier Create may have saved the estimate before it failed.
        // Then this one finishes that estimate instead of making a second.
        if (!createdRef.current && saveTriedRef.current) await findSavedEstimate();
        const already = createdRef.current;
        let savedId: string;
        let savedProjectId: string | null;
        if (already) {
          savedId = already.id;
          savedProjectId = projectId || already.projectId;
          // Rows first: the discount is checked against the saved rows.
          if (roofing) await roofAreasRef.current?.saveAll(savedId);
          else await estimateService.updateLineItems(savedId, persistableLineItems);
          const savedProject =
            projects.find((p) => p.id === savedProjectId) ?? (await projectService.getById(already.projectId));
          const ownPropertyId = propertyId && propertyId !== savedProject?.propertyId ? propertyId : null;
          await estimateService.update(savedId, {
            title: title.trim(),
            description: description || null,
            projectId: already.projectId === savedProjectId ? undefined : savedProjectId,
            clientId: selectedProject?.clientId ?? (manualClientId || null),
            // Only sent when it changes, like an edit.
            ...(ownPropertyId !== already.propertyId ? { propertyId: ownPropertyId } : {}),
            markup: calc.markup,
            discount,
            taxRate,
            depositAmount,
            termsTemplate,
            profileId: profileId || null,
          });
        } else {
          saveTriedRef.current = true;
          // The id goes in the draft too, so reopening the form after a lost
          // connection still finds the estimate if it was saved.
          writeSavedDraft(draft, roofScope, newIdRef.current);
          const clientId = selectedProject?.clientId ?? (manualClientId || null);
          const { projectCreated, project, estimate: createdEstimate } = await createEstimateForClient(
            { projectService, estimateService },
            {
              id: newIdRef.current,
              companyId: profile.companyId,
              // Empty string means "none selected" in this <select>.
              projectId: projectId || null,
              clientId,
              clientName: clients.find((c) => c.id === clientId)?.name ?? null,
              // Auto: picks the job at this property. With a project: kept on
              // the estimate when it is not the project's own property.
              property: clientProperties.find((p) => p.id === propertyId) ?? null,
              title: title.trim(),
              description: description || undefined,
              lineItems: persistableLineItems,
              markup: calc.markup,
              discount,
              taxRate,
              depositAmount,
              estimateType,
              termsTemplate,
              profileId: profileId || null,
            },
            basePath
          );
          // Keep the picker honest for anyone who navigates back: an
          // auto-created project is a real project and belongs in the list.
          if (projectCreated && project) setProjects((prev) => [...prev, project]);
          savedId = createdEstimate.id;
          savedProjectId = createdEstimate.projectId;
          markCreated(createdEstimate);
          // Areas were drafted before the estimate existed; saveAll puts
          // them on it, then the total is worked out from what was saved.
          if (roofing && roofingAreas.length > 0) {
            await roofAreasRef.current?.saveAll(savedId);
            await estimateService.recalculateTotal(savedId);
          }
        }
        await saveSchedule(savedId, savedProjectId);
        editedRef.current = false;
        router.push(`${basePath}/${savedId}`);
      }
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save estimate.";
      // What browsers say when a request never got an answer.
      const reason = /failed to fetch|load failed|networkerror/i.test(message) ? "The connection dropped." : message;
      if (estimate || !saveTriedRef.current) {
        setError(reason);
      } else {
        // Did the estimate itself get saved? Say so, rather than "failed".
        const known = createdRef.current ? true : await findSavedEstimate().catch(() => null);
        setPartlySaved(!!createdRef.current);
        // Leaving now would lose what did not get saved.
        if (createdRef.current) editedRef.current = true;
        setError(
          createdRef.current
            ? `The estimate was saved, but not all of it. ${reason} Everything you typed is still here. Press Finish saving to complete it.`
            : known === null
              ? `Couldn't confirm the save. ${reason} Press Create again. It won't make a second copy.`
              : reason
        );
      }
    } finally {
      setSaving(false);
    }
  }


  // Document-layout step props, built once so each step reads the same values.
  const jobSectionProps: JobSectionProps = {
    layout, estimateType, setEstimateType, typeLocked, roofV2, projects, clients, projectId, setProjectId,
    manualClientId: effectiveClientId, setManualClientId, clientLocked: partlySaved || !!estimate?.signature, selectedProject, clientProperties, propertyId, setPropertyId: chooseProperty,
    pickedProjectProperty, propertyPickableWithProject: true, projectLabel, propertyLoadError, termsTemplate, setTermsTemplate, setShowNewProjectModal, setShowNewClientModal,
    setShowNewPropertyModal,
  };
  const scopeSectionProps: ScopeSectionProps = {
    layout, estimateType, estimate, companyId: profile?.companyId ?? "", showStep, roofAreasRef, roofingAreas,
    setRoofingAreas, areaLineItems, setAreaLineItems, lineItems, setLineItems, estimatePhotos, setEstimatePhotos,
    refreshRoofingTotals, title, description, setTitle, setDescription, areaFocused, setAreaFocused, focusBlockRef,
  };
  const missing = validateEstimateDraft(calcDraft, { clientPropertyCount: clientProperties.length })
    .filter((i) => i.field === "client" || i.field === "property" || i.field === "title")
    .map((i) => FIELD_LABEL[i.field].toLowerCase());
  const pricingSectionProps: PricingSectionProps = {
    layout, estimateType, roofingAreas, areaLineItems, lineItems, missing, total,
    errorCount: [fieldErrors.total, fieldErrors.discount, fieldErrors.deposit].filter(Boolean).length,
    markup: calc.markup, markupPercent, discount,
    taxRate, depositAmount, setMarkupPercent, setDiscount, setTaxRate, setDepositAmount,
  };

  return (
    <SectionStyleContext.Provider value={layout === "document" ? "document" : "card"}>
    <>
    {/* Trailing padding clears the sticky action bar, plus the bottom
        nav when it's there — 65px less to reserve when it isn't. */}
    <FieldErrorContext.Provider value={fieldErrors}>
    <form
      onSubmit={handleSubmit}
      onPointerDownCapture={() => { touchedRef.current = true; }}
      onKeyDownCapture={() => { touchedRef.current = true; }}
      onFocusCapture={(e) => {
        if (focusBlockRef.current && !focusBlockRef.current.contains(e.target as Node)) setAreaFocused(false);
      }}
      className={`${layout === "document" ? "w-full bg-[var(--doc-page)] p-0 text-[var(--doc-ink)] lg:rounded-2xl lg:p-4 [&_.text-foreground]:text-[var(--doc-ink)] [&_.text-muted-foreground]:text-[var(--doc-muted)]" : "mx-auto max-w-6xl"} lg:pb-28 ${navHidden ? "pb-24" : "pb-40"} ${
        layout === "document"
          ? "w-full lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-5"
          : "space-y-4"
      }`}
    >
      {layout === "document" && (
        <div className="col-span-full mb-2 flex flex-wrap items-center gap-3 px-2 lg:col-span-2 lg:mb-3 lg:px-0">
          <Link
            href={basePath}
            onClick={(e) => {
              if (!editedRef.current || e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              void leaveForm(() => router.push(basePath));
            }}
            className="tap-area shrink-0 text-xs font-medium text-[var(--doc-muted)] hover:text-[var(--doc-ink)]">
            ← Estimates
          </Link>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--doc-line)]" />
          <h1 className={`font-[family-name:var(--font-doc-display)] text-base font-semibold lg:text-lg ${title.trim() ? "text-[var(--doc-ink)]" : "text-[var(--doc-hint)]"}`}>
            {title.trim() || "Untitled estimate"}
          </h1>
          <div className="basis-full">
            <HowItWorks guide={HOW_IT_WORKS.estimateForm} className="-mt-1.5" />
          </div>
        </div>
      )}


      {layout === "steps" && (
        <nav aria-label="Estimate steps" className="flex flex-wrap items-center gap-2 text-sm">
          {STEP_LABELS.map((label, i) => (
            <button
              key={label}
              type="button"
              onClick={() => setStep(i + 1)}
              aria-current={step === i + 1 ? "step" : undefined}
              className={`rounded-full px-3 py-1 ${step === i + 1 ? "bg-foreground text-background" : "border border-border text-muted-foreground"}`}
            >
              {i + 1}. {label}
            </button>
          ))}
        </nav>
      )}

      {/* Compact metadata — Client & Project and Estimate Details are
          document metadata, not the workspace, so they run full-width
          above the two-column split rather than competing with Line
          Items for the wide left column. */}
      {isDocLayout(layout) && (
        <div className="mb-2 space-y-1.5 lg:mb-0">
      {draftRestored && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[var(--doc-tint)] px-3 py-1.5 text-xs text-[var(--doc-accent-strong)]">
          <span>Unsaved draft restored</span>
          <button type="button" onClick={discardSavedDraft} className="shrink-0 font-semibold hover:underline">
            Discard draft
          </button>
        </div>
      )}
          <span className="hidden text-[13px] font-medium text-[var(--doc-label)] lg:block">Estimate type</span>
          <EstimateTypeToggle estimateType={estimateType} setEstimateType={setEstimateType} typeLocked={typeLocked} />
        </div>
      )}
      <SlideTrack ref={slideRef} enabled={layout === "document"} errorIndices={errorStepIndices} labels={layout === "document" ? DOC_STEP_LABELS : ["Client & job", "Scope", "Pricing & totals"]}>
      {isDocLayout(layout) ? (<>
        <StepCard n={1} title="Who and where" errors={[fieldErrors.client, fieldErrors.property].filter(Boolean).length}>
          <JobSection {...jobSectionProps} />
          <FieldScheduleSection ref={scheduleRef} companyId={profile?.companyId ?? null} estimateId={estimate?.id ?? null} projectId={projectId} projects={projects} onPeopleChange={setAssignedNames} onEdited={() => { if (estimate) editedRef.current = true; }} />
        </StepCard>
        <StepCard n={2} title="What" errors={fieldErrors.title ? 1 : 0}>
          <TitleScopeFields title={title} description={description} setTitle={setTitle} setDescription={setDescription} />
          <TermsPicker termsTemplate={termsTemplate} setTermsTemplate={setTermsTemplate} />
        </StepCard>
        <StepCard n={3} title="Scope">
          <ScopeTemplates layout={layout} estimateType={estimateType} roofAreasRef={roofAreasRef} savedAreaTemplates={savedAreaTemplates} />
          <ScopeSection {...scopeSectionProps} />
          <QuickQuotePanel techNames={assignedNames} onAdd={addQuoteLines} />
          {quoteNote && <p role="alert" className="text-xs text-[var(--doc-danger)]">{quoteNote}</p>}
        </StepCard>
        <PricingSection {...pricingSectionProps} />
      </>) : (<>
      <div className={layout === "document" ? "space-y-3 lg:col-start-1 lg:row-start-2" : "space-y-4"}>

      <ScopeTemplates
        layout={layout}
        estimateType={estimateType}
        roofAreasRef={roofAreasRef}
        savedAreaTemplates={savedAreaTemplates}
      />





      {layout === "document" && (
        <JobSection
          layout={layout}
          estimateType={estimateType}
          setEstimateType={setEstimateType}
          typeLocked={typeLocked}
          roofV2={roofV2}
          projects={projects}
          clients={clients}
          projectId={projectId}
          setProjectId={setProjectId}
          manualClientId={manualClientId}
          setManualClientId={setManualClientId}
          selectedProject={selectedProject}
          clientProperties={clientProperties}
          propertyId={propertyId}
          setPropertyId={setPropertyId}
          pickedProjectProperty={pickedProjectProperty}
          termsTemplate={termsTemplate}
          setTermsTemplate={setTermsTemplate}
          setShowNewProjectModal={setShowNewProjectModal}
          setShowNewClientModal={setShowNewClientModal}
          setShowNewPropertyModal={setShowNewPropertyModal}
        />
      )}

            {layout !== "document" && (<>
      {/* ---------- 1. CLIENT & PROJECT ---------- */}
{showStep(1) && (
  <JobSection
    layout={layout}
    estimateType={estimateType}
    setEstimateType={setEstimateType}
    typeLocked={typeLocked}
    roofV2={roofV2}
    projects={projects}
    clients={clients}
    projectId={projectId}
    setProjectId={setProjectId}
    manualClientId={manualClientId}
    setManualClientId={setManualClientId}
    selectedProject={selectedProject}
    clientProperties={clientProperties}
    propertyId={propertyId}
    setPropertyId={setPropertyId}
    pickedProjectProperty={pickedProjectProperty}
    termsTemplate={termsTemplate}
    setTermsTemplate={setTermsTemplate}
    setShowNewProjectModal={setShowNewProjectModal}
    setShowNewClientModal={setShowNewClientModal}
    setShowNewPropertyModal={setShowNewPropertyModal}
  />
)}
</>)}

      {/* ---------- 2. ESTIMATE DETAILS ---------- */}
{layout !== "document" && showStep(2) && (
<Section icon={FileText} title="Estimate Details" accent>
  {/* Toggle button – stays above the fields */}
  <div className="flex justify-end -mt-1 mb-2">
    <button
      type="button"
      onClick={() => setDetailsOpen(!detailsOpen)}
      className="text-muted-foreground hover:text-foreground transition-transform"
      aria-label={detailsOpen ? "Collapse details" : "Expand details"}
    >
      <svg
        className={`w-4 h-4 transition-transform duration-200 ${detailsOpen ? "rotate-180" : ""}`}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
      </svg>
    </button>
  </div>

  {/* Collapsible content */}
  <div
    className={`overflow-hidden transition-all duration-200 ease-in-out ${
      detailsOpen ? "max-h-[2000px] opacity-100" : "max-h-0 opacity-0"
    }`}
  >
    <div className="space-y-3">
      {/* Row: Title + Terms & Conditions side by side — both are
          single-line metadata fields, so they share a row instead of
          each claiming a full-width block. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className={LABEL}>Title *</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            placeholder="Short title for this estimate"
            className={FIELD}
          />
        </div>

        {/* Terms & Conditions template — the KEY is saved with the
            estimate; the text itself lives once in lib/estimateTerms.ts
            and is shown on Estimate Detail, the customer portal, and
            the PDF, all reading through the same source. */}
        <div className="space-y-1.5">
          <label className={LABEL}>Terms &amp; Conditions</label>
          <select
            value={termsTemplate}
            aria-label="Terms and conditions"
            onChange={(e) => setTermsTemplate(e.target.value as EstimateTermsTemplateKey)}
            className={FIELD}
          >
            {ESTIMATE_TERMS_TEMPLATE_OPTIONS.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Description */}
      <div className="space-y-1.5">
        <label className={LABEL}>Description</label>
        <textarea
          ref={descriptionRef}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          placeholder="Project overview shown on the estimate and its PDF"
          className={`${FIELD} resize-none overflow-hidden`}
        />
      </div>

      <p className="text-[10.5px] leading-relaxed text-muted-foreground line-clamp-2">
        {ESTIMATE_TERMS_TEMPLATE_OPTIONS.find((t) => t.key === termsTemplate)?.body}
      </p>

      {/* Business Profile is chosen in a popup right at submit time
          (see the Modal below, triggered from handleSubmit) rather
          than as an always-visible field here. */}

      {/* Locked message – shown only when type is locked */}
      {typeLocked && (
        <p className="text-[10px] text-muted-foreground -mt-1">
          Locked — this estimate already has {estimateType === "roofing" ? "roof areas" : "line items"} recorded.
        </p>
      )}
    </div>
  </div>
</Section>
)}

      </div>
      {/* End compact metadata. Below: the two-column workspace — Line
          Items (and, for an edit-page roofing/photo estimate, Roof
          Areas/Photos) as the primary ~70% column, Pricing & Totals as
          a sticky ~30% sidebar. Collapses to a single stacked column
          below `lg`, in the same top-to-bottom order as before. */}
      <div className={layout === "document" ? "contents" : "lg:grid lg:grid-cols-[1fr_320px] lg:items-start lg:gap-5"}>
      <div className={layout === "document" ? "space-y-3 lg:col-start-1 lg:row-start-3" : "space-y-4 lg:min-w-0"}>

      <ScopeSection
        layout={layout}
        estimateType={estimateType}
        estimate={estimate}
        companyId={profile?.companyId ?? ""}
        showStep={showStep}
        roofAreasRef={roofAreasRef}
        roofingAreas={roofingAreas}
        setRoofingAreas={setRoofingAreas}
        areaLineItems={areaLineItems}
        setAreaLineItems={setAreaLineItems}
        lineItems={lineItems}
        setLineItems={setLineItems}
        estimatePhotos={estimatePhotos}
        setEstimatePhotos={setEstimatePhotos}
        refreshRoofingTotals={refreshRoofingTotals}
        title={title}
        description={description}
        setTitle={setTitle}
        setDescription={setDescription}
        areaFocused={areaFocused}
        setAreaFocused={setAreaFocused}
        focusBlockRef={focusBlockRef}
      />

      </div>
      {/* ---------- 6. PRICING & TOTALS (sticky sidebar) ----------
          sm:max-w-sm keeps this from stretching edge-to-edge with a
          loose, over-spread 4-column field grid in the tablet-width
          range below `lg` (where it isn't in the sidebar grid column
          yet, so nothing else constrains its width) — the exact range
          that read as "taking excessive space." Unconstrained again at
          `lg`, where the 320px sidebar column already does that job. */}
      {showStep(3) && (
      <div className={layout === "document" ? "lg:col-start-2 lg:row-start-2 lg:row-span-2 lg:sticky lg:top-6 lg:self-start" : "mt-4 sm:max-w-sm lg:sticky lg:top-4 lg:mt-0 lg:max-w-none"}>
      {layout === "document" && (
        <div className="mb-3 rounded-xl bg-[var(--doc-surface)] p-3 text-[13px] text-[var(--doc-ink)] shadow-sm">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--doc-muted)]">Summary</div>
          <div className="mt-1 truncate font-semibold">{title.trim() || "Untitled estimate"}</div>
          <div className="truncate text-[var(--doc-muted)]">
            {reviewClientName || "No client yet"}
            {reviewPropertyLabel ? ` · ${reviewPropertyLabel}` : ""}
          </div>
          <div className="mt-1 text-[var(--doc-muted)]">
            {reviewItemCount} {estimateType === "roofing" ? "roof area" : "line item"}
            {reviewItemCount === 1 ? "" : "s"}
          </div>
        </div>
      )}
      <PricingSection
        layout={layout}
        estimateType={estimateType}
        roofingAreas={roofingAreas}
        areaLineItems={areaLineItems}
        lineItems={lineItems}
        missing={missing}
        errorCount={0}
        total={total}
        markup={calc.markup}
        markupPercent={markupPercent}
        discount={discount}
        taxRate={taxRate}
        depositAmount={depositAmount}
        setMarkupPercent={setMarkupPercent}
        setDiscount={setDiscount}
        setTaxRate={setTaxRate}
        setDepositAmount={setDepositAmount}
      />
      </div>
      )}
      </div>
      </>)}
      </SlideTrack>

      {/* ---------- STICKY ACTIONS ----------
          Offset by the 65px mobile bottom nav so the Save button is
          never hidden behind it; flush to the viewport from lg up,
          where that nav isn't rendered. Carries the total too, so the
          number stays visible however far down the form you are. */}
{layout === "steps" && (
  <div className="flex items-center justify-between gap-2">
    <button type="button" disabled={step === 1} onClick={() => setStep((n) => Math.max(1, n - 1))} className="rounded-lg border border-input px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-40">
      Back
    </button>
    <button type="button" disabled={step === STEP_LABELS.length} onClick={() => setStep((n) => Math.min(STEP_LABELS.length, n + 1))} className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background disabled:opacity-40">
      {step < STEP_LABELS.length ? `Next: ${STEP_LABELS[step]}` : "Last step"}
    </button>
  </div>
)}
<div className={`sticky bottom-0 z-30 border-t border-[var(--doc-line)] bg-[color-mix(in_srgb,var(--doc-surface)_95%,transparent)] px-2 py-2 text-[var(--doc-ink)] backdrop-blur supports-[backdrop-filter]:bg-[color-mix(in_srgb,var(--doc-surface)_80%,transparent)] lg:px-4[&_.text-foreground]:text-[var(--doc-ink)] [&_.text-muted-foreground]:text-[var(--doc-muted)] ${layout === "document" ? "lg:col-span-2" : "-mx-4 sm:-mx-6"}`}>
  {/* A failed save shows here, beside the button that was pressed: at the
      top of the form it was off screen on phones and on later steps. */}
  {error && (
    <div role="alert" aria-live="assertive" className="mx-auto mb-2 max-w-6xl rounded-lg border border-[var(--doc-danger)]/40 bg-[var(--doc-danger)]/10 px-3 py-2 text-[13px] font-medium text-[var(--doc-danger)]">
      {error}
    </div>
  )}
  {showFieldErrors && errorEntries.length > 0 && (
    <div role="alert" aria-live="assertive" className="mx-auto mb-2 max-w-6xl rounded-lg border border-[var(--doc-danger)]/40 bg-[var(--doc-danger)]/10 px-3 py-2 text-[var(--doc-danger)]">
      <div className="text-[13px] font-semibold">
        {estimate ? "Can't save yet" : "Can't create yet"} — {errorEntries.length} {errorEntries.length === 1 ? "thing needs" : "things need"} fixing:
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {errorEntries.map(([field, message]) => (
          <button
            key={field}
            type="button"
            title={message}
            onClick={() => { if (layout === "document") slideRef.current?.goTo(DOC_FIELD_STEP[field]); }}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--doc-danger)]/40 bg-[var(--doc-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--doc-danger)] hover:bg-[var(--doc-danger)]/10"
          >
            {FIELD_LABEL[field]}
            {layout === "document" && <span className="text-[11px] opacity-70">· {DOC_STEP_LABELS[DOC_FIELD_STEP[field]]}</span>}
          </button>
        ))}
      </div>
    </div>
  )}
  <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
    <div className={`min-w-0 ${layout === "document" ? "lg:invisible" : ""}`}>
      <div className="text-[11px] font-medium text-muted-foreground">Total</div>
      <div className="truncate text-sm font-bold text-foreground sm:text-base">{formatMoney(total)}</div>
    </div>
    <div className="flex shrink-0 gap-1.5 sm:gap-2">
      <button
        type="button"
        onClick={() => void leaveForm(() => router.back())}
        className={buttonClass("secondary", "h-11 px-3 text-[13px] lg:h-[34px]")}
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={saving}
        className="inline-flex h-11 items-center rounded-lg lg:h-[34px] bg-[var(--doc-accent)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--doc-accent-hover)] disabled:opacity-50"
      >
        {saving ? "Saving…" : estimate ? "Save Changes" : partlySaved ? "Finish saving" : "Create"}
      </button>
    </div>
  </div>
</div>
    </form>
    </FieldErrorContext.Provider>

    <Modal open={showNewPropertyModal} onClose={() => setShowNewPropertyModal(false)} title="New Property">
      {showNewPropertyModal && (propertyListClientId || manualClientId) && (
        <PropertyForm
          clientId={propertyListClientId || manualClientId}
          onCancel={() => setShowNewPropertyModal(false)}
          onSaved={(created) => {
            setClientProperties((prev) => [...prev, created]);
            setAllProperties((prev) => [...prev, created]);
            chooseProperty(created.id);
            setShowNewPropertyModal(false);
          }}
        />
      )}
    </Modal>
    <Modal open={showNewProjectModal} onClose={() => setShowNewProjectModal(false)} title="New Project">
      <ProjectForm
        onCreated={(created) => {
          setProjects((prev) => [...prev, created]);
          selectProject(created);
          setShowNewProjectModal(false);
        }}
        onCancel={() => setShowNewProjectModal(false)}
      />
    </Modal>

    <Modal open={showNewClientModal} onClose={() => setShowNewClientModal(false)} title="New Client">
      <ClientForm
        client={null}
        companyId={profile?.companyId ?? ""}
        onClose={() => setShowNewClientModal(false)}
        onSaved={(created) => {
          setClients((prev) => [...prev, created]);
          setManualClientId(created.id);
          setShowNewClientModal(false);
        }}
      />
    </Modal>

    <Modal
      open={showProfileModal}
      onClose={() => { if (!saving) setShowProfileModal(false); }}
      title={estimate ? "Review changes" : "Review estimate"}
    >
      <div className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Type</dt>
          <dd className="font-medium">{estimateType === "roofing" ? "Roofing" : "Standard"}</dd>
          <dt className="text-muted-foreground">Client</dt>
          <dd className="font-medium">{reviewClientName || "—"}</dd>
          <dt className="text-muted-foreground">Project</dt>
          <dd className="font-medium">{selectedProject?.name || "Auto — client's project"}</dd>
          {reviewPropertyLabel && (
            <>
              <dt className="text-muted-foreground">Property</dt>
              <dd className="font-medium">{reviewPropertyLabel}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Title</dt>
          <dd className="font-medium">{title.trim()}</dd>
          <dt className="text-muted-foreground">{estimateType === "roofing" ? "Roof areas" : "Line items"}</dt>
          <dd className="font-medium">{reviewItemCount}</dd>
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="font-medium">{formatMoney(calc.subtotal)}</dd>
          {calc.markup > 0 && (
            <>
              <dt className="text-muted-foreground">Profit</dt>
              <dd className="font-medium">{formatMoney(calc.markup)}</dd>
            </>
          )}
          {calc.discount > 0 && (
            <>
              <dt className="text-muted-foreground">Discount</dt>
              <dd className="font-medium">−{formatMoney(calc.discount)}</dd>
            </>
          )}
          {calc.tax > 0 && (
            <>
              <dt className="text-muted-foreground">Tax</dt>
              <dd className="font-medium">{formatMoney(calc.tax)}</dd>
            </>
          )}
          <dt className="font-semibold">Total</dt>
          <dd className="font-semibold">{formatMoney(total)}</dd>
          {calc.depositAmount > 0 && (
            <>
              <dt className="text-muted-foreground">Balance after deposit</dt>
              <dd className="font-medium">{formatMoney(calc.balanceDue)}</dd>
            </>
          )}
        </dl>
        {total === 0 && (
          <p role="status" className="rounded-lg border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-3 py-2 text-xs leading-relaxed text-[var(--doc-notice-text)]">
            This estimate has no price yet. It saves at $0.00, and you can add the price later.
          </p>
        )}
        {estimate?.signature && (
          <p className="border-l-2 border-[#0B5F5E] bg-[#F8F9F7] px-3 py-2 text-xs leading-relaxed text-[#1B2430]">
            Signed by the customer. Saving keeps the signature. If the total changes, the customer approves the new total with one tap on their estimate link, and the invoice updates after that.
            {estimate.signedSnapshot && (
              <> The version they signed ({formatMoney(estimate.signedSnapshot.total)}) stays on record.</>
            )}
          </p>
        )}
        {profiles.length > 0 && (
          <div>
            <label className={LABEL}>Business Profile</label>
            <select
              autoFocus
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className={FIELD}
            >
              <option value="">Company default</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.companyName}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-muted-foreground">
              Controls the name, logo, and contact info on this estimate&apos;s PDF, email, and customer portal only.
            </p>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => setShowProfileModal(false)}
            disabled={saving}
            className={buttonClass("secondary", "h-11 px-3 text-sm lg:h-[34px]")}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setShowProfileModal(false);
              await performSubmit();
            }}
            className={buttonClass("teal", "h-11 px-3 text-sm lg:h-[34px]")}
          >
            {saving ? "Saving…" : estimate ? "Save Changes" : partlySaved ? "Finish saving" : "Create Estimate"}
          </button>
        </div>
      </div>
    </Modal>
    {dialog}
    </>
    </SectionStyleContext.Provider>
  );
}
