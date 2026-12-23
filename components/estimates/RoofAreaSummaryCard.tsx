"use client";

/**
 * Read-only summary row for one Roof Area on the Estimate Detail page.
 * Shows a table row (No., description, quantity, repair cost) that
 * expands to the area's defect, location, corrective action, materials
 * and cost split. Displays fields already on the RoofingArea model
 * (lib/services/roofingAreaService.ts); adds no new calculations.
 * Photos are read only for an "Images Available"/"No Images" status —
 * thumbnails are intentionally never rendered here (see
 * RoofingAreasEditorV2 / the Edit page for the full photo UI).
 */
import { useState } from "react";
import { formatMoney } from "@/lib/format";
import { ChevronDown } from "lucide-react";
import type { RoofingArea } from "@/lib/services/roofingAreaService";
import type { EstimateAreaLineItem } from "@/lib/services/estimateAreaLineItemService";
import { isFilledAreaLineItem } from "@/lib/services/areaLineItemDisplay";

/** Column template shared with the table header in EstimateDetail. */
export const ROOF_AREA_ROW_GRID =
  "grid grid-cols-[28px_minmax(0,1fr)_auto_16px] items-center gap-2 sm:grid-cols-[40px_minmax(0,1fr)_96px_110px_16px] sm:gap-3";


/** What a row needs from a line item: the area's own rows, or the same rows as scope lines. */
type AreaItem = Pick<EstimateAreaLineItem, "id" | "category" | "name" | "description" | "quantity" | "unitPrice" | "total"> & { unit?: string | null };

const TRUNCATE_AT = 90;

function TruncatedText({ text, className = "" }: { text: string; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > TRUNCATE_AT;
  return (
    <div>
      <p className={`whitespace-pre-wrap ${className} ${!expanded && isLong ? "line-clamp-2" : ""}`}>{text}</p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-0.5 text-xs font-medium text-[var(--doc-accent-strong)] hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function Field({ label, value, emphasize = false }: { label: string; value: string | null | undefined; emphasize?: boolean }) {
  if (!value) return null;
  return (
    <div>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--doc-muted)]">{label}</span>
      <div className={`mt-0.5 text-[13px] leading-snug ${emphasize ? "font-semibold text-[var(--doc-ink)]" : "text-[var(--doc-ink)]"}`}>
        <TruncatedText text={value} className={emphasize ? "font-semibold text-[var(--doc-ink)]" : ""} />
      </div>
    </div>
  );
}

export function RoofAreaSummaryCard({ area, index, areaSubtotal, items = [] }: { area: RoofingArea; index: number; areaSubtotal: number; items?: AreaItem[] }) {
  // Open by default so the area detail reads without a tap; each row still collapses.
  const [open, setOpen] = useState(true);
  const hasImages = (area.beforePhotos?.length ?? 0) > 0 || (area.afterPhotos?.length ?? 0) > 0;
  const hasDetail = area.defect || area.location || area.correctiveAction || area.materialsIncluded;
  const hasQuantity = !!area.quantity;
  // Repair cost + this area's line items: the same area figure the
  // customer sees on the portal and PDF (areaSubtotal = its line items).
  // areaTotal is the legacy V1 figure, for areas with neither.
  const repairCost = (area.estimatedRepairCost || 0) + areaSubtotal || area.areaTotal;
  const filledItems = items.filter(isFilledAreaLineItem);
  const costSplit = [
    { label: "Material", value: area.materialCost ?? 0 },
    { label: "Labor", value: area.laborCost ?? 0 },
    { label: "Tax", value: area.tax ?? 0 },
  ].filter((c) => Math.abs(c.value) > 0.005);

  return (
    <div className="border-t border-[var(--doc-line)] first:border-t-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`${ROOF_AREA_ROW_GRID} w-full px-3 py-3 text-left hover:bg-[var(--doc-tint)]`}
      >
        <span className="text-xs font-semibold text-[var(--doc-hint)]">{String(index + 1).padStart(2, "0")}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-[var(--doc-ink)]">{area.areaName}</span>
          {area.location && <span className="block truncate text-xs text-[var(--doc-muted)]">{area.location}</span>}
        </span>
        <span className="hidden text-right text-xs text-[var(--doc-muted)] sm:block">
          {hasQuantity ? `${area.quantity}${area.quantityUnit ? ` ${area.quantityUnit}` : ""}` : null}
        </span>
        <span className="text-right text-sm font-semibold text-[var(--doc-ink)]">{repairCost ? formatMoney(repairCost) : null}</span>
        <ChevronDown className={`size-4 text-[var(--doc-muted)] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="space-y-3 px-3 pb-4 pl-[52px] sm:pl-[52px]">
          {area.measurements && <div className="text-xs text-[var(--doc-muted)]">Measurements: {area.measurements}</div>}

          {(hasDetail || hasQuantity) && (
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              <Field label="Location" value={area.location} emphasize />
              <Field label="Defect" value={area.defect} />
              <Field label="Corrective action" value={area.correctiveAction} />
              <Field label="Materials included" value={area.materialsIncluded} />
              {hasQuantity && (
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--doc-muted)]">Quantity</span>
                  <div className="mt-0.5 text-[13px] text-[var(--doc-ink)]">
                    {area.quantity}{area.quantityUnit ? ` ${area.quantityUnit}` : ""}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Same fields as the customer PDF and portal: type (labor /
              material / travel / other), name, description, quantity and
              unit, unit price, total. Blank rows are left out, as they are
              on those. */}
          {filledItems.length > 0 && (
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--doc-muted)]">Line items</span>
              <ul className="mt-1 divide-y divide-[var(--doc-line)]">
                {filledItems.map((li) => (
                  <li key={li.id} className="py-2 text-[13px]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 text-[var(--doc-ink)]">
                        <span className="font-medium">{li.name || "—"}</span>
                        <span className="ml-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--doc-muted)]">{li.category}</span>
                      </span>
                      <strong className="shrink-0 text-[var(--doc-ink)]">{formatMoney(li.total)}</strong>
                    </div>
                    <div className="text-xs text-[var(--doc-muted)]">
                      {li.quantity}
                      {li.unit ? ` ${li.unit}` : ""} × {formatMoney(li.unitPrice)}
                    </div>
                    {li.description && <p className="mt-0.5 whitespace-pre-wrap text-xs text-[var(--doc-muted)]">{li.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Only the cost splits and the photo note that have something in them. */}
          {(costSplit.length > 0 || hasImages) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--doc-line)] pt-3">
              {costSplit.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--doc-muted)]">
                  {costSplit.map((c) => (
                    <span key={c.label}>
                      {c.label} <strong className="text-[var(--doc-ink)]">{formatMoney(c.value)}</strong>
                    </span>
                  ))}
                </div>
              )}
              {hasImages && <span className="text-xs font-medium text-[var(--doc-accent-strong)]">Images available</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
