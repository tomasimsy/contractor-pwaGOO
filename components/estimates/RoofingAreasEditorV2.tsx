"use client";

/**
 * Estimate Roof V2 — per-area editor.
 *
 * Extends the proven V1 RoofingAreasEditor pattern (per-area Set-based
 * saving/deleting/saved state — verified independent under the "save
 * Area 2 only" acceptance test) with: measurements, inspection notes,
 * general notes, and an embedded RoofingAreaLineItemEditor per area.
 *
 * Kept as a separate component from RoofingAreasEditor (V1) rather than
 * modifying it in place — the live Estimate page's Roofing tab renders
 * V1 today and must keep working unmodified while V2 is verified.
 *
 * Independence guarantees (per the "must never affect other areas" spec):
 * - Core fields (name/scope/total/measurements/notes) saved via onSave,
 *   scoped by area.id — same as V1.
 * - Line items saved via RoofingAreaLineItemEditor, one mounted instance
 *   per area (keyed by area.id), each with its own local state and its
 *   own estimateAreaLineItemService.replaceForArea(areaId, ...) call —
 *   architecturally cannot touch another area's line item rows.
 * - Photos saved/loaded per area.id, same as V1.
 * - savingAreaIds/deletingAreaIds/savedAreaIds are Set<UUID> keyed by
 *   area id — saving Area 2 only ever adds/removes area 2's id from
 *   these sets, never affecting Area 1/3's rendered button state.
 */
import { useState, useCallback, useRef, useEffect, useImperativeHandle, forwardRef } from "react";
import { formatMoney } from "@/lib/format";
import { Plus, Trash2, Upload, Camera, ChevronDown } from "lucide-react";
import { NumberField } from "@/components/ui/NumberField";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { useToast } from "@/components/ui/useToast";
import { useServices } from "@/components/providers/ServicesProvider";
import type { DraftAreaLineItem } from "./RoofingAreaLineItemEditor";
import { RoofingAreaLineItemEditor, type RoofingAreaLineItemEditorHandle } from "./RoofingAreaLineItemEditor";
import { calculateAreaRepairCost, calculateLineItemTotal } from "@/lib/services/financialCalculations";
import { roofAreaSubtotal } from "@/lib/services/areaSubtotals";
import { PhotoUploadError, uploadEstimatePhoto } from "@/lib/uploads/photoUpload";
import { ROOFING_AREA_QUANTITY_UNITS, type RoofingAreaQuantityUnit } from "@/lib/services/roofingAreaService";
import type { RoofingArea, RoofingPhoto } from "@/lib/services";
import { autoResizeTextarea } from "@/lib/autoResizeTextarea";
import { EMERGENCY_ROOF_AREA_TEMPLATE } from "@/lib/estimateQuickTemplates";
import type { RoofingAreaTemplate } from "@/lib/services/roofingAreaTemplateService";
import type { UUID } from "@/lib/services/types";


// The stored name of the catch-all area is still "General items" (lookups in
// EstimateForm match on it). Only the displayed text changes.
const GENERAL_AREA_STORED_NAME = "General items";
const GENERAL_AREA_LABEL = "Other work (not roof)";
const displayAreaName = (name: string) => (name === GENERAL_AREA_STORED_NAME ? GENERAL_AREA_LABEL : name);
// An area "needs details" until it has a cost or a line item. Measurements are
// no longer entered in this form, so they don't count toward completeness.
const areaNeedsDetails = (cost: number, itemCount: number) => cost === 0 && itemCount === 0;

export interface RoofingAreaSaveInput {
  id?: UUID;
  estimateId: UUID;
  companyId: UUID;
  areaName: string;
  sequenceNumber: number;
  scopeItems: string | null;
  areaTotal: number;
  measurements: string | null;
  inspectionNotes: string | null;
  notes: string | null;
  quantity: number;
  quantityUnit: RoofingAreaQuantityUnit | null;
  defect: string | null;
  location: string | null;
  correctiveAction: string | null;
  materialsIncluded: string | null;
  materialCost: number;
  laborCost: number;
  tax: number;
}

/* Field styles for the area editor. "document" rows read as a table: a tan label cell beside the input. */
const LABEL_DEFAULT = "block text-[10px] font-medium text-foreground mb-0.5";
// Document layout: one system for every field, label and button in an area.
// Labels sit above inputs at every width; the numeric row, Repair Item text
// and photos all share the same 40px control height and 8px radius.
const LABEL_DOC = "block text-[13px] font-medium text-[var(--doc-label)]";
const LABEL_STACK = LABEL_DOC;
const INPUT_DEFAULT = "w-full rounded-lg border border-input bg-card px-2 py-1.5 text-sm text-foreground focus:border-ring focus:outline-none";
// Field: white control with a visible hairline border; teal ring on focus.
const FIELD_BOX_DOC = "w-full min-w-0 min-h-11 lg:min-h-10 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 text-[14px] leading-5 text-[var(--doc-ink)] outline-none transition-[border-color,box-shadow] placeholder:text-[var(--doc-hint)] hover:border-[var(--doc-hint)] focus:border-[var(--doc-accent)] focus:ring-[3px] focus:ring-[var(--doc-accent)]/20";
const INPUT_DOC = `${FIELD_BOX_DOC} tabular-nums`;
const FIELD_DOC_LIGHT = FIELD_BOX_DOC;
const TEXTAREA_DEFAULT = "w-full resize-none overflow-hidden rounded-lg border border-input bg-card px-2 py-1.5 text-sm text-foreground focus:border-ring focus:outline-none";
const TEXTAREA_DOC = `${FIELD_BOX_DOC} resize-none overflow-hidden py-2.5`;
// Label column beside its field on desktop; stacked on phones.
// Label directly above its field at every width: no side columns to squeeze.
const ROW_DOC = "flex min-w-0 flex-col gap-1.5";
const GRID_DOC = "grid grid-cols-1 gap-4 lg:grid-cols-2";
// Buttons: one filled primary per area at most; everything else outlined or ghost.
const BTN_DOC_PRIMARY = "inline-flex h-11 lg:h-10 items-center justify-center gap-2 rounded-lg bg-[var(--doc-accent)] px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--doc-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50";
const BTN_DOC_OUTLINE = "inline-flex h-11 lg:h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-[13px] font-medium text-[var(--doc-accent-strong)] transition-colors hover:border-[var(--doc-accent)] hover:bg-[var(--doc-accent-tint)] disabled:cursor-not-allowed disabled:opacity-50";
// Collapsible section header inside an area: a plain row with a Show/Hide
// action in teal, not another box. No border, no fill, so areas stay the
// only card on the page.
const SECTION_HEAD_DOC = "flex min-h-11 lg:min-h-10 w-full cursor-pointer items-center justify-between gap-2 py-2 text-left text-[14px] font-semibold text-[var(--doc-ink)] transition-colors hover:text-[var(--doc-accent-strong)] focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--doc-accent)]";
// Estimated cost: a read-only tinted readout, clearly not an input.
const CALC_DOC = "flex items-center justify-between gap-3 border-t border-[var(--doc-line)] pt-3";

export interface RoofingAreasEditorV2Props {
  /** Reports each area's line items as they change (document layout tables). */
  onLineItemsChange?: (areaId: UUID, items: DraftAreaLineItem[]) => void;
  /** Each area's line items, so the editor can warn when an area has both
   * cost entries and line items (both count toward the total). */
  areaLineItems?: Record<string, DraftAreaLineItem[]>;
  /** "document" uses the cost-estimate palette (tan headers, cream panels). */
  variant?: "default" | "document";
  estimateId: UUID;
  /** Needed to save/load the technician-created roof-area templates
   * below (company-scoped) — optional only because a couple of test/
   * story call sites don't pass it and the Save/Load Template UI
   * simply doesn't render without it. */
  companyId?: UUID;
  areas: RoofingArea[];
  onChange: (areas: RoofingArea[]) => void;
  /**
   * Saves the area's own fields and returns the saved RoofingArea (with
   * its real, server-assigned companyId) — the return value matters
   * here: on an area's very first save, this component immediately
   * needs the fresh companyId to save that area's line items in the
   * SAME action, and the `areas` prop won't reflect it until the next
   * render commits.
   */
  onSave: (area: RoofingAreaSaveInput) => Promise<RoofingArea>;
  onDelete: (areaId: UUID) => Promise<void>;
  /** Called once per "Save Area" click, after both the area's own
   * fields AND its line items have saved, so the parent can recalculate
   * the estimate's subtotal/total (derived from every area's line items
   * combined — see EstimateService.recalculateTotal). */
  onAreaLineItemsSaved?: () => void;
}

/** Lets the PARENT FORM save every area in one action.
 *
 * Needed because saving an area is not something the parent can do on
 * its own: each area's LINE ITEMS save through refs held inside this
 * component (lineItemEditorRefs), and those need the freshly-saved
 * area's server-assigned companyId/id. Without this handle, a
 * form-level "Save changes" would persist the estimate and silently
 * drop every roof-area edit. Same pattern as ProjectExpensesPanelRef. */
export interface RoofingAreasEditorV2Ref {
  /** Adds the emergency roof-area template (same as the editor's own button). */
  addEmergencyArea: () => void;
  /** Adds a saved roof-area template as a new area. */
  addFromTemplate: (template: RoofingAreaTemplate) => void;
  /** Adds an empty line item of the given category to one area. */
  addLineItem: (areaId: UUID, category: DraftAreaLineItem["category"]) => void;
  /** Appends filled line rows to one area (Quick quote). False when that area's editor isn't mounted. */
  appendLineItems: (areaId: UUID, rows: Omit<DraftAreaLineItem, "sequenceNumber">[]) => boolean;
  /** `estimateIdOverride` — pass the estimate's real id when this is
   * being called right after the PARENT estimate itself was just
   * created in the same submit (a brand-new estimate has no id yet
   * while its roof areas are being drafted, so every drafted area's
   * own `estimateId` field is still empty at that point). Omit it for
   * the ordinary "editing an already-saved estimate" case, where every
   * area already carries the real estimateId. */
  saveAll: (estimateIdOverride?: UUID) => Promise<void>;
}

function RoofingAreasEditorV2Inner(
  { variant = "default", estimateId, companyId, areas, onChange, onSave, onDelete, onAreaLineItemsSaved, onLineItemsChange, areaLineItems }: RoofingAreasEditorV2Props,
  ref: React.ForwardedRef<RoofingAreasEditorV2Ref>
) {
  const doc = variant === "document";
  const { roofingAreaService, roofingAreaTemplateService } = useServices();
  const [savingAreaIds, setSavingAreaIds] = useState<Set<UUID>>(new Set());
  const [deletingAreaIds, setDeletingAreaIds] = useState<Set<UUID>>(new Set());
  const [savedAreaIds, setSavedAreaIds] = useState<Set<UUID>>(new Set());
  const [uploading, setUploading] = useState<{ [key: string]: boolean }>({});
  const [areaPhotos, setAreaPhotos] = useState<{ [areaId: string]: { before: RoofingPhoto[]; after: RoofingPhoto[] } }>({});
  const [areaTemplates, setAreaTemplates] = useState<RoofingAreaTemplate[]>([]);
  const [savingTemplateAreaIds, setSavingTemplateAreaIds] = useState<Set<UUID>>(new Set());
  const lineItemEditorRefs = useRef<{ [areaId: string]: RoofingAreaLineItemEditorHandle | null }>({});
  const fileInputRefs = useRef<{ [key: string]: HTMLInputElement | null }>({});
const [photoOpen, setPhotoOpen] = useState<Record<string, boolean>>({});
  // Collapsible area bodies — same "compact rows, not big cards"
  // concept the estimate's line-item projects use. Keyed by area.id
  // (stable across a rename), not area name, so collapsing/typing
  // never fights with a key-driven remount.
  const [collapsedAreas, setCollapsedAreas] = useState<Record<string, boolean>>({});
  // First time an area id is seen, it opens collapsed if it is already complete
  // and stays open if it still needs details. After that the user's toggle wins,
  // so typing into an open area never collapses it under the cursor.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsedAreas((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const area of areas) {
        if (next[area.id] !== undefined) continue;
        const cost = calculateAreaRepairCost(area.materialCost ?? 0, area.laborCost ?? 0);
        const itemCount = areaLineItems?.[area.id]?.length ?? 0;
        next[area.id] = !areaNeedsDetails(cost, itemCount);
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [areas, areaLineItems]);
  const summaryFor = (area: (typeof areas)[number]) => {
    const repairCost = calculateAreaRepairCost(area.materialCost ?? 0, area.laborCost ?? 0);
    const items = areaLineItems?.[area.id] ?? [];
    const itemCount = items.length;
    // The area's full amount (repair cost + its line items), the same figure
    // the estimate page, portal and PDF show for this area.
    const cost = roofAreaSubtotal(repairCost, items.map((li) => ({ total: calculateLineItemTotal(li) })));
    const photoCount = (areaPhotos[area.id]?.before.length ?? 0) + (areaPhotos[area.id]?.after.length ?? 0);
    return { cost, itemCount, photoCount, needsDetails: areaNeedsDetails(repairCost, itemCount) };
  };
  useEffect(() => {
    const loadPhotos = async () => {
      const photos: { [areaId: string]: { before: RoofingPhoto[]; after: RoofingPhoto[] } } = {};
      for (const area of areas) {
        try {
          photos[area.id] = await roofingAreaService.getPhotosForArea(area.id);
        } catch (err) {
          console.error(`Failed to load photos for area ${area.id}:`, err);
          photos[area.id] = { before: [], after: [] };
        }
      }
      setAreaPhotos(photos);
    };
    if (areas.length > 0) loadPhotos();
  }, [areas, roofingAreaService]);

  useEffect(() => {
    if (!companyId) return;
    roofingAreaTemplateService.listForCompany(companyId).then(setAreaTemplates).catch((err) => {
      console.error("Failed to load roof area templates:", err);
    });
  }, [companyId, roofingAreaTemplateService]);

  /** Prefills a brand-new area from a technician-saved template — same
   * "starting point, not a live link" contract as the hardcoded
   * EMERGENCY_ROOF_AREA_TEMPLATE above, just sourced from the
   * company's own saved templates instead of a fixed preset. */
  const handleAddFromTemplate = useCallback(
    (template: RoofingAreaTemplate) => {
      const newArea: Partial<RoofingArea> = {
        id: crypto.randomUUID() as UUID,
        estimateId,
        areaName: template.areaName,
        sequenceNumber: areas.length,
        scopeItems: template.scopeItems,
        areaTotal: 0,
        measurements: "",
        inspectionNotes: "",
        notes: "",
        quantity: template.quantity,
        quantityUnit: template.quantityUnit,
        defect: template.defect,
        location: template.location,
        correctiveAction: template.correctiveAction,
        materialsIncluded: template.materialsIncluded,
        materialCost: template.materialCost,
        laborCost: template.laborCost,
        
        estimatedRepairCost: calculateAreaRepairCost(template.materialCost, template.laborCost),
        companyId: "" as UUID,
      };
      onChange([...areas, newArea as RoofingArea]);
    },
    [areas, estimateId, onChange]
  );

  /** Saves the CURRENT state of one area's fields as a new named,
   * company-scoped template the technician can reuse on future
   * estimates — a snapshot at the moment of saving, never a live link
   * back to this area (editing the area later never touches the
   * template, and vice versa). */
  const { ask, dialog } = useConfirmDialog();
  const { notify, toast } = useToast();

  const handleSaveAreaAsTemplate = useCallback(
    async (area: RoofingArea) => {
      if (!companyId) return;
      const name = await ask({
        title: "Save this area as a template",
        confirmLabel: "Save template",
        reasonLabel: "Template name",
        reasonDefault: area.areaName || "",
      });
      if (!name) return;
      setSavingTemplateAreaIds((prev) => new Set([...prev, area.id]));
      try {
        const created = await roofingAreaTemplateService.create({
          companyId,
          name: name.trim(),
          areaName: area.areaName,
          quantity: area.quantity ?? 1,
          quantityUnit: area.quantityUnit ?? null,
          defect: area.defect ?? null,
          location: area.location ?? null,
          correctiveAction: area.correctiveAction ?? null,
          materialsIncluded: area.materialsIncluded ?? null,
          scopeItems: area.scopeItems ?? null,
          materialCost: area.materialCost ?? 0,
          laborCost: area.laborCost ?? 0,
          tax: 0,
        });
        setAreaTemplates((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      } catch (err) {
        console.error("Failed to save area template:", err);
        notify("Failed to save template. Please try again.");
      } finally {
        setSavingTemplateAreaIds((prev) => {
          const next = new Set(prev);
          next.delete(area.id);
          return next;
        });
      }
    },
    [companyId, roofingAreaTemplateService]
  );

  const handlePhotoUpload = useCallback(
    async (areaId: UUID, photoType: "before" | "after", file: File) => {
      const area = areas.find((a) => a.id === areaId);
      if (!area?.companyId) {
        notify("Please save the roof area first before uploading photos.");
        return;
      }

      const uploadKey = `${areaId}-${photoType}`;
      setUploading((prev) => ({ ...prev, [uploadKey]: true }));
      try {
        await uploadEstimatePhoto({ estimateId, areaId, photoType, file });

        const updatedPhotos = await roofingAreaService.getPhotosForArea(areaId);
        setAreaPhotos((prev) => ({ ...prev, [areaId]: updatedPhotos }));
      } catch (error) {
        console.error("Photo upload error:", error);
        // Every failure is shown: the readable reason from the upload helper, or the raw message.
        notify(
          error instanceof PhotoUploadError
            ? error.message
            : `Failed to upload photo: ${error instanceof Error ? error.message : "Unknown error"}`
        );
      } finally {
        setUploading((prev) => ({ ...prev, [uploadKey]: false }));
      }
    },
    [areas, estimateId, roofingAreaService]
  );

  const handleDeletePhoto = useCallback(
    async (areaId: UUID, photoId: UUID) => {
      if ((await ask({ title: "Delete this photo?", confirmLabel: "Delete", destructive: true })) === null) return;
      try {
        await roofingAreaService.deletePhoto(photoId, "Deleted by user");
        setAreaPhotos((prev) => ({
          ...prev,
          [areaId]: {
            before: prev[areaId].before.filter((p) => p.id !== photoId),
            after: prev[areaId].after.filter((p) => p.id !== photoId),
          },
        }));
      } catch (error) {
        console.error("Failed to delete photo:", error);
        notify("Failed to delete photo. Please try again.");
      }
    },
    [roofingAreaService]
  );

  const handleAddArea = useCallback(() => {
    // One more than the highest "Area N" in use, so deleting Area 1 from
    // [Area 1, Area 2] and adding again gives "Area 3", not a duplicate "Area 2".
    const highestAreaNumber = areas.reduce((max, a) => {
      const match = /^Area (\d+)$/.exec((a.areaName ?? "").trim());
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    const newArea: Partial<RoofingArea> = {
      id: crypto.randomUUID() as UUID,
      estimateId,
      areaName: `Area ${highestAreaNumber + 1}`,
      sequenceNumber: areas.length,
      scopeItems: "",
      areaTotal: 0,
      measurements: "",
      inspectionNotes: "",
      notes: "",
      quantity: 1,
      quantityUnit: null,
      defect: "",
      location: "",
      correctiveAction: "",
      materialsIncluded: "",
      materialCost: 0,
      laborCost: 0,
      tax: 0,
      estimatedRepairCost: 0,
      companyId: "" as UUID,
    };
    onChange([...areas, newArea as RoofingArea]);
  }, [areas, estimateId, onChange]);

  /** Same one-click "starting point, not a saved template" pattern as
   * the standard estimate's "Load Emergency Response Template" —
   * prefills a brand-new area's fields with emergency-leak boilerplate
   * the technician then edits for the actual job, instead of typing
   * the same defect/corrective-action text from scratch every time. */
  const handleAddEmergencyTemplateArea = useCallback(() => {
    const t = EMERGENCY_ROOF_AREA_TEMPLATE;
    const newArea: Partial<RoofingArea> = {
      id: crypto.randomUUID() as UUID,
      estimateId,
      areaName: t.areaName,
      sequenceNumber: areas.length,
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
      companyId: "" as UUID,
    };
    onChange([...areas, newArea as RoofingArea]);
  }, [areas, estimateId, onChange]);

  const handleUpdateArea = useCallback(
    (id: UUID, updates: Partial<RoofingArea>) => {
      onChange(areas.map((a) => (a.id === id ? { ...a, ...updates } : a)));
    },
    [areas, onChange]
  );

  /** The save for ONE area, without UI chrome — throws instead of
   * alerting so a caller can decide how to surface it. */
  const saveOneArea = useCallback(
    async (area: RoofingArea, estimateIdOverride?: UUID) => {
      if (!area.areaName.trim()) {
        throw new Error(`Area ${(area.sequenceNumber ?? 0) + 1}: a name is required before saving.`);
      }
      const saved = await onSave({
        id: area.id,
        estimateId: estimateIdOverride ?? area.estimateId,
        companyId: area.companyId,
        areaName: area.areaName,
        sequenceNumber: area.sequenceNumber,
        scopeItems: area.scopeItems,
        areaTotal: area.areaTotal,
        measurements: area.measurements ?? null,
        inspectionNotes: area.inspectionNotes ?? null,
        notes: area.notes ?? null,
        quantity: area.quantity ?? 1,
        quantityUnit: area.quantityUnit ?? null,
        defect: area.defect ?? null,
        location: area.location ?? null,
        correctiveAction: area.correctiveAction ?? null,
        materialsIncluded: area.materialsIncluded ?? null,
        materialCost: area.materialCost ?? 0,
        laborCost: area.laborCost ?? 0,
        tax: 0,
      });
      // The step the parent cannot reach on its own.
      await lineItemEditorRefs.current[area.id]?.save(saved.companyId, saved.id);
      return saved;
    },
    [onSave]
  );

  /** Saves the area first if it's never been saved (companyId is only
   * ever set by a real, persisted row — see the FK-violation comment
   * on saveOneArea's caller), then reflects the saved fields into
   * `areas` via onChange. A no-op returning the area unchanged if it's
   * already saved. Used by the photo upload buttons below so "Add
   * Before/After Photo" always works instead of staying disabled with
   * a "save the area first" tooltip — clicking it saves the area for
   * you, the same write saveAll() already does at form-submit time. */
  const ensureAreaSaved = useCallback(
    async (area: RoofingArea): Promise<RoofingArea> => {
      if (area.companyId) return area;
      const saved = await saveOneArea(area);
      onChange(areas.map((a) => (a.id === area.id ? saved : a)));
      return saved;
    },
    [areas, onChange, saveOneArea]
  );

  useImperativeHandle(
    ref,
    () => ({
      addEmergencyArea() {
        handleAddEmergencyTemplateArea();
      },
      addFromTemplate(template: RoofingAreaTemplate) {
        handleAddFromTemplate(template);
      },
      addLineItem(areaId: UUID, category: DraftAreaLineItem["category"]) {
        lineItemEditorRefs.current[areaId]?.addItem(category);
      },
      appendLineItems(areaId: UUID, rows: Omit<DraftAreaLineItem, "sequenceNumber">[]) {
        const editor = lineItemEditorRefs.current[areaId];
        if (!editor) return false;
        editor.appendItems(rows);
        return true;
      },
      async saveAll(estimateIdOverride?: UUID) {
        // Together: each area writes only its own rows, and the estimate's
        // total is recalculated once, by the form, after all of them.
        // Waits for every area, then throws the first failure so the form
        // shows it and does NOT navigate away.
        const results = await Promise.allSettled(areas.map((area) => saveOneArea(area, estimateIdOverride)));
        const failed = results.find((r) => r.status === "rejected");
        if (failed) throw failed.reason;
        if (areas.length > 0) onAreaLineItemsSaved?.();
      },
    }),
    [areas, saveOneArea, onAreaLineItemsSaved, handleAddEmergencyTemplateArea, handleAddFromTemplate]
  );

  const handleSaveArea = useCallback(
    async (area: RoofingArea) => {
      if (!area.areaName.trim()) {
        notify("Area name is required.");
        return;
      }
      setSavingAreaIds((prev) => new Set([...prev, area.id]));
      try {
        const saved = await onSave({
          id: area.id,
          estimateId: area.estimateId,
          companyId: area.companyId,
          areaName: area.areaName,
          sequenceNumber: area.sequenceNumber,
          scopeItems: area.scopeItems,
          areaTotal: area.areaTotal,
          measurements: area.measurements ?? null,
          inspectionNotes: area.inspectionNotes ?? null,
          notes: area.notes ?? null,
          quantity: area.quantity ?? 1,
          quantityUnit: area.quantityUnit ?? null,
          defect: area.defect ?? null,
          location: area.location ?? null,
          correctiveAction: area.correctiveAction ?? null,
          materialsIncluded: area.materialsIncluded ?? null,
          materialCost: area.materialCost ?? 0,
          laborCost: area.laborCost ?? 0,
          tax: 0,
        });
        // One button, two writes: the area's own fields (just saved
        // above) and this area's line items (below), using `saved`'s
        // real companyId AND real id directly rather than waiting for
        // either to arrive via props on the next render — passing the
        // stale draft id here (a brand-new area's client-generated
        // crypto.randomUUID(), never written to `estimate_areas`) was
        // the exact cause of "violates foreign key constraint
        // estimate_area_line_items_estimate_area_id_fkey" on a new
        // area's first save.
        await lineItemEditorRefs.current[area.id]?.save(saved.companyId, saved.id);
        onAreaLineItemsSaved?.();
        setSavedAreaIds((prev) => new Set([...prev, area.id]));
        setTimeout(() => {
          setSavedAreaIds((prev) => {
            const next = new Set(prev);
            next.delete(area.id);
            return next;
          });
        }, 2000);
      } catch (error) {
        // console.warn, not console.error — see RoofingAreaLineItemEditor's
        // matching comment: this is typically an expected validation
        // failure (already shown via the alert below and the line item
        // editor's inline banner), not a bug, and console.error triggers
        // Next's full-page dev overlay even when the error is caught.
        console.warn("Failed to save area:", area.id, error instanceof Error ? error.message : JSON.stringify(error));
        // Surface the real reason (e.g. a line-item validation message
        // from the ref'd RoofingAreaLineItemEditor.save() call above) —
        // the line item editor already shows this inline too, but the
        // area-level alert should say the same thing, not a generic
        // "try again" that hides what actually needs fixing.
        notify(error instanceof Error ? error.message : "Failed to save roof area. Please try again.");
      } finally {
        setSavingAreaIds((prev) => {
          const next = new Set(prev);
          next.delete(area.id);
          return next;
        });
      }
    },
    [onSave, onAreaLineItemsSaved]
  );

  const handleDeleteArea = useCallback(
    async (areaId: UUID) => {
      if ((await ask({ title: "Delete this roof area?", confirmLabel: "Delete", destructive: true })) === null) return;
      setDeletingAreaIds((prev) => new Set([...prev, areaId]));
      try {
        await onDelete(areaId);
        onChange(areas.filter((a) => a.id !== areaId));
      } catch (error) {
        console.error("Failed to delete area:", areaId, error);
        notify("Failed to delete roof area. Please try again.");
      } finally {
        setDeletingAreaIds((prev) => {
          const next = new Set(prev);
          next.delete(areaId);
          return next;
        });
      }
    },
    [areas, onChange, onDelete]
  );

  if (areas.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-input p-8 text-center">
        <p className="text-sm text-muted-foreground mb-3">No roof areas yet</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleAddArea}
            disabled={savingAreaIds.size > 0 || deletingAreaIds.size > 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="size-4" /> Add First Area
          </button>
          <button
            type="button"
            onClick={handleAddEmergencyTemplateArea}
            disabled={savingAreaIds.size > 0 || deletingAreaIds.size > 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-input px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
          >
            <Plus className="size-4" /> {EMERGENCY_ROOF_AREA_TEMPLATE.label}
          </button>
          {areaTemplates.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                const t = areaTemplates.find((t) => t.id === e.target.value);
                if (t) handleAddFromTemplate(t);
              }}
              className="rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none"
            >
              <option value="">Load a saved template…</option>
              {areaTemplates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>
    );
  }

  const allSummaries = areas.map(summaryFor);
  const summaryTotals = {
    needingDetails: allSummaries.filter((s) => s.needsDetails).length,
    photos: allSummaries.reduce((n, s) => n + s.photoCount, 0),
    cost: allSummaries.reduce((n, s) => n + s.cost, 0),
  };

  return (
    <div className="space-y-3">
      <div className={`flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[13px] ${doc ? "px-1 text-[var(--doc-muted)]" : "rounded-lg bg-muted px-2.5 py-2 text-muted-foreground"}`}>
        <span><strong className="font-semibold text-foreground">{areas.length}</strong> {areas.length === 1 ? "area" : "areas"}</span>
        <span><strong className="font-semibold text-foreground">{summaryTotals.photos}</strong> {summaryTotals.photos === 1 ? "photo" : "photos"}</span>
        <span className={summaryTotals.needingDetails > 0 ? (doc ? "font-semibold text-[var(--doc-warn)]" : "font-semibold text-amber-800") : undefined}>
          {summaryTotals.needingDetails} {summaryTotals.needingDetails === 1 ? "needs" : "need"} details
        </span>
        <span className="ml-auto text-[var(--doc-muted)]">Area costs <strong className="font-semibold tabular-nums text-foreground">{formatMoney(summaryTotals.cost)}</strong></span>
      </div>
      {areas.map((area, idx) => (
        /* Each area is a TINTED card with a solid header bar. Every
           area card used to be `bg-[var(--doc-surface)]` on a white page, so two
           adjacent areas were indistinguishable — reported live: "I
           still can't distinguish between 2 areas, both are white."
           The card now sits on `bg-muted` with its FIELDS on `bg-card`,
           inverting the usual nesting so the boundary is obvious, and
           the numbered header makes "which area am I in" readable at a
           glance while scrolling. Tokens only — no `dark:` variants,
           which key off the OS rather than this app's data-theme. */
        <div key={area.id} className={doc ? "overflow-hidden rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)]" : "overflow-hidden rounded-xl border border-primary  shadow-sm"}>
          <div
            className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 cursor-pointer select-none ${doc ? "bg-[var(--doc-tint)]" : "bg-primary"}`}
            onClick={(e) => {
              setCollapsedAreas((prev) => ({ ...prev, [area.id]: !prev[area.id] }));
              // A textarea measured while hidden reads height 0; size them once shown.
              const card = e.currentTarget.parentElement;
              requestAnimationFrame(() => card?.querySelectorAll("textarea").forEach((el) => autoResizeTextarea(el as HTMLTextAreaElement)));
            }}
          >
            <h3 className={`flex min-w-[11rem] flex-1 items-center gap-3 font-semibold ${doc ? "text-[var(--doc-ink)]" : "text-primary-foreground"}`}>
              <span className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${doc ? "bg-[var(--doc-accent)] text-white" : "bg-primary-foreground/20"}`}>
                {idx + 1}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="min-w-0 truncate break-words text-[15px] leading-5">
                  {area.areaName ? displayAreaName(area.areaName) : <span className={doc ? "text-[var(--doc-warn)]" : "text-[var(--doc-warn)]"}>Unnamed area</span>}
                </span>
                {collapsedAreas[area.id] && (
                  <span className={`truncate text-[12px] font-normal leading-4 ${doc ? "text-[var(--doc-muted)]" : "text-primary-foreground/80"}`}>
                    {[
                      area.measurements?.trim(),
                      `${summaryFor(area).itemCount} ${summaryFor(area).itemCount === 1 ? "item" : "items"}`,
                      `${summaryFor(area).photoCount} ${summaryFor(area).photoCount === 1 ? "photo" : "photos"}`,
                    ].filter(Boolean).join(" · ")}
                  </span>
                )}
              </span>
            </h3>
            <div className="flex shrink-0 flex-wrap items-center gap-1 lg:gap-2">
              {summaryFor(area).needsDetails && (
                <span className={doc ? "rounded-full bg-[var(--doc-notice)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--doc-notice-text)]" : "rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900"}>Needs details</span>
              )}
              <span className={doc ? "text-[15px] font-semibold tabular-nums text-[var(--doc-ink)]" : "text-xs font-semibold tabular-nums text-primary-foreground/90"}>
                {formatMoney(summaryFor(area).cost)}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteArea(area.id);
                }}
                disabled={deletingAreaIds.has(area.id) || savingAreaIds.has(area.id)}
                aria-label="Delete area"
                title="Delete area"
                className={doc
                  ? "inline-flex size-11 lg:size-8 shrink-0 items-center justify-center rounded-lg text-[var(--doc-muted)] transition-colors hover:bg-[var(--doc-danger-tint)] hover:text-[var(--doc-danger)] disabled:opacity-50"
                  : "shrink-0 rounded-md p-1 text-primary-foreground/80 transition-colors hover:bg-primary-foreground/15 hover:text-primary-foreground disabled:opacity-50"}
              >
                <Trash2 className="size-4" />
              </button>
              <span
                aria-hidden
                className={doc ? "inline-flex w-5 shrink-0 items-center justify-center text-[var(--doc-muted)] lg:size-8" : "contents"}
              >
                <ChevronDown
                  className={`size-4 shrink-0 transition-transform ${doc ? "" : "text-primary-foreground/80"} ${collapsedAreas[area.id] ? "-rotate-90" : ""}`}
                />
              </span>
            </div>
          </div>

          {/* Collapsed areas stay MOUNTED, only hidden: the line item
              editor below keeps its rows in its own state, so unmounting
              it on collapse threw away unsaved rows (and, on a new
              estimate, every row of that area) and skipped them on save. */}
          <div className={collapsedAreas[area.id] ? "hidden" : undefined}>


  <div className={doc ? "space-y-3 p-3" : "space-y-2 p-2"}>
  {/* Title only. Measurements and Notes are hidden: Repair Item covers the
      detail. Stored values are kept and still shown on the PDF/portal. */}
  <div>
    <label className={doc ? LABEL_STACK : "block text-[10px] font-medium text-foreground mb-0.5"}>Title</label>
    <input
      type="text"
      value={area.areaName}
      onChange={(e) => handleUpdateArea(area.id, { areaName: e.target.value })}
      className={doc ? FIELD_DOC_LIGHT : INPUT_DEFAULT}
      placeholder="e.g., Front Slope"
    />
  </div>

  {/* ---- Repair Item (collapsible, open by default) ---- */}
  <details
    open
    className={doc ? "group border-t border-[var(--doc-line)] pt-1" : "rounded-lg border border-border bg-card/50 p-2"}
    // Still re-measure on open: a textarea's ref callback fires while
    // display:none if this is ever collapsed and reopened (or starts
    // collapsed for an area whose data was loaded some other way) —
    // scrollHeight reads 0 then, so pre-existing long text wouldn't
    // get its height until the box was touched otherwise.
    onToggle={(e) => {
      if (!(e.currentTarget as HTMLDetailsElement).open) return;
      e.currentTarget.querySelectorAll("textarea").forEach((el) => autoResizeTextarea(el as HTMLTextAreaElement));
    }}
  >
    <summary className={doc ? `${SECTION_HEAD_DOC} cursor-pointer list-none` : "text-xs font-semibold uppercase tracking-wide text-muted-foreground cursor-pointer select-none"}>
      Repair item
      {doc && (
        <span className="ml-auto inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--doc-accent-strong)]">
          <span className="group-open:hidden">Show</span>
          <span className="hidden group-open:inline">Hide</span>
          <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
        </span>
      )}
    </summary>
    <div className={doc ? "space-y-4 pt-3" : "mt-2 space-y-2"}>
      <div className={doc ? GRID_DOC : "grid grid-cols-1 gap-2 sm:grid-cols-2"}>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Defect</label>
          <textarea
            ref={autoResizeTextarea}
            value={area.defect ?? ""}
            onChange={(e) => {
              handleUpdateArea(area.id, { defect: e.target.value });
              autoResizeTextarea(e.target);
            }}
            className={doc ? TEXTAREA_DOC : TEXTAREA_DEFAULT}
            placeholder="Describe the defect"
            rows={3}
          />
        </div>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Location</label>
          <input
            type="text"
            value={area.location ?? ""}
            onChange={(e) => handleUpdateArea(area.id, { location: e.target.value })}
            className={doc ? INPUT_DOC : INPUT_DEFAULT}
            placeholder="e.g., NE corner"
          />
        </div>
      </div>

      <div className={doc ? GRID_DOC : "grid grid-cols-1 gap-2 sm:grid-cols-2"}>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Corrective Action</label>
          <textarea
            ref={autoResizeTextarea}
            value={area.correctiveAction ?? ""}
            onChange={(e) => {
              handleUpdateArea(area.id, { correctiveAction: e.target.value });
              autoResizeTextarea(e.target);
            }}
            className={doc ? TEXTAREA_DOC : TEXTAREA_DEFAULT}
            placeholder="Planned repair"
            rows={3}
          />
        </div>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Materials Included</label>
          <textarea
            ref={autoResizeTextarea}
            value={area.materialsIncluded ?? ""}
            onChange={(e) => {
              handleUpdateArea(area.id, { materialsIncluded: e.target.value });
              autoResizeTextarea(e.target);
            }}
            className={doc ? TEXTAREA_DOC : TEXTAREA_DEFAULT}
            placeholder="Materials included"
            rows={3}
          />
        </div>
      </div>

      {/* Two per row on phones, four across on desktop. Labels sit above
          each input here so the Unit select has the full cell width. */}
      <div className={doc ? "grid grid-cols-2 gap-3 lg:grid-cols-4" : "grid grid-cols-2 gap-2 lg:grid-cols-4"}>
        <div className="min-w-0">
          <label className={doc ? LABEL_STACK : LABEL_DEFAULT}>Qty</label>
          <NumberField
            min="0"
            value={area.quantity ?? 1}
            onValueChange={(n) => handleUpdateArea(area.id, { quantity: n })}
            className={doc ? `${INPUT_DOC} mt-1` : INPUT_DEFAULT}
          />
        </div>
        <div className="min-w-0">
          <label className={doc ? LABEL_STACK : LABEL_DEFAULT}>Unit</label>
          <select
            value={area.quantityUnit ?? ""}
            onChange={(e) => handleUpdateArea(area.id, { quantityUnit: (e.target.value || null) as RoofingAreaQuantityUnit | null })}
            className={doc ? `${INPUT_DOC} mt-1 pr-7` : INPUT_DEFAULT}
          >
            <option value="">—</option>
            {ROOFING_AREA_QUANTITY_UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label className={doc ? LABEL_STACK : LABEL_DEFAULT}>Material $</label>
          <NumberField
            min="0"
            value={area.materialCost ?? 0}
            onValueChange={(n) => handleUpdateArea(area.id, { materialCost: n })}
            className={doc ? `${INPUT_DOC} mt-1` : INPUT_DEFAULT}
          />
        </div>
        <div className="min-w-0">
          <label className={doc ? LABEL_STACK : LABEL_DEFAULT}>Labor $</label>
          <NumberField
            min="0"
            value={area.laborCost ?? 0}
            onValueChange={(n) => handleUpdateArea(area.id, { laborCost: n })}
            className={doc ? `${INPUT_DOC} mt-1` : INPUT_DEFAULT}
          />
        </div>
      </div>

      {(area.materialCost ?? 0) + (area.laborCost ?? 0) > 0 && (areaLineItems?.[area.id]?.length ?? 0) > 0 && (
        <p role="status" className="rounded-lg border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-2 py-1.5 text-xs leading-snug text-[var(--doc-notice-text)]">
          This area has material or labour costs and line items. Both count toward the total, so check the same work isn&apos;t entered twice.
        </p>
      )}
      <div className={doc ? CALC_DOC : "flex items-center justify-between rounded-lg border border-border bg-card px-2 py-1.5 text-sm"}>
        <span className={doc ? "text-[14px] font-semibold text-[var(--doc-accent-strong)]" : "text-muted-foreground"}>
          Estimated repair cost{doc && <span className="ml-2 text-[12px] font-normal text-[var(--doc-muted)]">material + labor</span>}
        </span>
        <span className={doc ? "text-lg font-bold tabular-nums text-[var(--doc-accent-strong)]" : "font-semibold text-foreground"}>
          {formatMoney(calculateAreaRepairCost(area.materialCost ?? 0, area.laborCost ?? 0))}
        </span>
      </div>
    </div>
  </details>

  {/* ---- Line Items: Labor / Material / Travel rows, per area ---- */}
  <div className={doc ? "space-y-1.5" : undefined}>
    <label className={doc ? "block text-[13px] font-semibold text-[var(--doc-ink)]" : LABEL_DEFAULT}>{doc ? (area.areaName === GENERAL_AREA_STORED_NAME ? GENERAL_AREA_LABEL : `Area #${areas.filter((x) => x.areaName !== "General items").indexOf(area) + 1}`) : "Line Items"}</label>
    <RoofingAreaLineItemEditor
      ref={(el) => {
        lineItemEditorRefs.current[area.id] = el;
      }}
      areaId={area.id}
      companyId={area.companyId || null}
      initialItems={areaLineItems?.[area.id]}
      onItemsChange={(items) => onLineItemsChange?.(area.id, items)}
    />
  </div>

  {/* ---- Photos (collapsible) ---- */}
{/* Photo section – custom collapsible with chevron */}
<div className={doc ? "border-t border-[var(--doc-line)] pt-1" : "rounded-lg border border-primary/25 bg-primary/5 p-2"}>
  {/* Header – clickable to toggle */}
  <div
    className={doc ? `${SECTION_HEAD_DOC} cursor-pointer` : "flex items-center justify-between cursor-pointer select-none"}
    onClick={() => setPhotoOpen(prev => ({ ...prev, [area.id]: !prev[area.id] }))}
  >
    <div className={doc ? "flex items-center gap-2" : "flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-primary"}>
      <Camera className={doc ? "size-4 text-[var(--doc-accent-strong)]" : "size-3.5 text-primary"} />
      Area Photos
      <span className="font-semibold normal-case tracking-normal text-[var(--doc-muted)]">
        ({(areaPhotos[area.id]?.before.length ?? 0) + (areaPhotos[area.id]?.after.length ?? 0)})
      </span>
    </div>
    {doc ? (
      <span className="ml-auto inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--doc-accent-strong)]">
        {photoOpen[area.id] ? "Hide" : "Show"}
        <ChevronDown className={`size-4 shrink-0 transition-transform ${photoOpen[area.id] ? "rotate-180" : ""}`} aria-hidden />
      </span>
    ) : (
      <button
        type="button"
        className="text-primary transition-transform duration-200"
        style={{ transform: photoOpen[area.id] ? 'rotate(180deg)' : 'rotate(0deg)' }}
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
    )}
  </div>

  {/* Content – collapses/expands */}
  <div
    className={`overflow-hidden transition-all duration-200 ease-in-out ${
      photoOpen[area.id] ? "max-h-[2000px] opacity-100 mt-2" : "max-h-0 opacity-0 mt-0"
    }`}
  >
    {(["before", "after"] as const).map((type) => (
      <div key={type} className={doc ? "space-y-2 px-3 py-3" : "space-y-1.5"}>
        <div className="flex items-center justify-between">
          <span className={doc ? "text-[13px] font-semibold capitalize text-[var(--doc-ink)]" : "text-xs font-semibold capitalize text-foreground"}>{type}</span>
          <input
            ref={(el) => {
              if (el) fileInputRefs.current[`${area.id}-${type}`] = el;
            }}
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                handlePhotoUpload(area.id, type, file);
                e.target.value = "";
              }
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={async () => {
              // No estimateId at all means the PARENT estimate hasn't
              // been created yet (a brand-new estimate being drafted) —
              // ensureAreaSaved would just fail with an FK error since
              // there's no real estimate row for the area to attach to
              // yet. Tell the user why up front instead of attempting
              // a save that's guaranteed to fail.
              if (!estimateId) {
                notify("Save the estimate first, then you can add photos for this area.");
                return;
              }
              if (!area.companyId) {
                setSavingAreaIds((prev) => new Set([...prev, area.id]));
                try {
                  await ensureAreaSaved(area);
                } catch (err) {
                  notify(err instanceof Error ? err.message : "Failed to save this area. Please try again.");
                  return;
                } finally {
                  setSavingAreaIds((prev) => {
                    const next = new Set(prev);
                    next.delete(area.id);
                    return next;
                  });
                }
              }
              fileInputRefs.current[`${area.id}-${type}`]?.click();
            }}
            disabled={uploading[`${area.id}-${type}`] || savingAreaIds.has(area.id)}
            title={savingAreaIds.has(area.id) ? "Saving area…" : ""}
            className={doc ? BTN_DOC_OUTLINE : "flex items-center gap-1 rounded-md border border-primary/40 px-2 py-0.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"}
          >
            <Upload className="size-3" />
            Add {type === "before" ? "Before" : "After"}
          </button>
        </div>

        {(areaPhotos[area.id]?.[type] || []).length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {(areaPhotos[area.id]?.[type] || []).map((photo) => (
              <div key={photo.id} className="relative overflow-hidden rounded-lg border border-border">
                <img
                  src={`/api/estimate-photos/download?path=${encodeURIComponent(photo.storagePath)}`}
                  alt={`${type} photo`}
                  className="h-16 w-full object-cover"
                  loading="lazy"
                />
                <button
                  type="button"
                  onClick={() => handleDeletePhoto(area.id, photo.id)}
                  className="absolute right-1 top-1 rounded-md bg-red-600 p-0.5 text-white hover:bg-red-700"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No {type} photos yet</p>
        )}
      </div>
    ))}
  </div>
</div>
</div>
          </div>

        </div>
      ))}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleAddArea}
          disabled={savingAreaIds.size > 0 || deletingAreaIds.size > 0}
          className={doc
            ? `${BTN_DOC_PRIMARY} flex-1 py-2.5 text-sm`
            : "flex-1 rounded-lg border-2 border-dashed border-primary/50 py-2.5 text-sm font-semibold text-primary transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50"}
        >
          <Plus className="inline size-4 mr-1" /> Add Another Area
        </button>
        {!doc && (
        <button
          type="button"
          onClick={handleAddEmergencyTemplateArea}
          disabled={savingAreaIds.size > 0 || deletingAreaIds.size > 0}
          className="rounded-lg border-2 border-dashed border-input py-2.5 px-3 text-sm font-semibold text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-50"
        >
          <Plus className="inline size-4 mr-1" /> {EMERGENCY_ROOF_AREA_TEMPLATE.label}
        </button>
        )}
        {!doc && areaTemplates.length > 0 && (
          <select
            value=""
            onChange={(e) => {
              const t = areaTemplates.find((t) => t.id === e.target.value);
              if (t) handleAddFromTemplate(t);
            }}
            className={`rounded-lg border-2 border-dashed px-3 py-2.5 text-sm font-semibold text-muted-foreground focus:outline-none ${doc ? "border-[var(--doc-line)] bg-[var(--doc-surface)]" : "border-input bg-card focus:border-ring"}`}
          >
            <option value="">Load a saved template…</option>
            {areaTemplates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        )}
      </div>
      {dialog}
      {toast}
    </div>
  );
}

export const RoofingAreasEditorV2 = forwardRef<RoofingAreasEditorV2Ref, RoofingAreasEditorV2Props>(
  RoofingAreasEditorV2Inner
);
RoofingAreasEditorV2.displayName = "RoofingAreasEditorV2";
