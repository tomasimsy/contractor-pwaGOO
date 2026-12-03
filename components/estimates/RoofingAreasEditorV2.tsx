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
import { Plus, Trash2, Upload, Camera, ChevronDown } from "lucide-react";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { useToast } from "@/components/ui/useToast";
import { useServices } from "@/components/providers/ServicesProvider";
import type { DraftAreaLineItem } from "./RoofingAreaLineItemEditor";
import { ROOFING_LINE_ITEMS_ENABLED } from "@/lib/featureFlags";
import { RoofingAreaLineItemEditor, type RoofingAreaLineItemEditorHandle } from "./RoofingAreaLineItemEditor";
import { calculateAreaRepairCost } from "@/lib/services/financialCalculations";
import { ROOFING_AREA_QUANTITY_UNITS, type RoofingAreaQuantityUnit } from "@/lib/services/roofingAreaService";
import type { RoofingArea, RoofingPhoto } from "@/lib/services";
import { autoResizeTextarea } from "@/lib/autoResizeTextarea";
import { EMERGENCY_ROOF_AREA_TEMPLATE } from "@/lib/estimateQuickTemplates";
import type { RoofingAreaTemplate } from "@/lib/services/roofingAreaTemplateService";
import type { UUID } from "@/lib/services/types";

const formatMoney = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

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
const LABEL_DOC = "self-stretch bg-[#F8F9F7] px-2.5 py-2 text-[13px] font-medium text-[#1B2430]";
const INPUT_DEFAULT = "w-full rounded-lg border border-input bg-card px-2 py-1.5 text-sm text-foreground focus:border-ring focus:outline-none";
const INPUT_DOC = "w-full border-0 bg-white px-2.5 py-2 text-[15px] font-medium text-[#1B2430] tabular-nums outline-none focus:bg-[#EEF6F5]";
const TEXTAREA_DEFAULT = "w-full resize-none overflow-hidden rounded-lg border border-input bg-card px-2 py-1.5 text-sm text-foreground focus:border-ring focus:outline-none";
// Light field for the roof area form in the document layout. The shared
// INPUT_DEFAULT uses bg-card, which renders dark on this theme.
const FIELD_DOC_LIGHT = "w-full rounded-lg border border-[#D9DDD7] bg-white px-2 py-1.5 text-sm text-[#1B2430] focus:border-[#0E7C7B] focus:outline-none";
const TEXTAREA_DOC ="w-full resize-none overflow-hidden border-0 bg-white px-2 py-1.5 text-sm text-[#1B2430] outline-none focus:bg-[#F8F9F7]";
const ROW_DOC = "grid grid-cols-[120px_minmax(0,1fr)] border-t border-[#E2E5E0]";
const GRID_DOC = "grid grid-cols-1 border-b border-[#E2E5E0] sm:grid-cols-2";

export interface RoofingAreasEditorV2Props {
  /** Reports each area's line items as they change (document layout tables). */
  onLineItemsChange?: (areaId: UUID, items: DraftAreaLineItem[]) => void;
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
  { variant = "default", estimateId, companyId, areas, onChange, onSave, onDelete, onAreaLineItemsSaved, onLineItemsChange }: RoofingAreasEditorV2Props,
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
        tax: template.tax,
        estimatedRepairCost: calculateAreaRepairCost(template.materialCost, template.laborCost, template.tax),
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
          tax: area.tax ?? 0,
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
        const formData = new FormData();
        formData.append("file", file);
        formData.append("estimateId", estimateId);
        formData.append("areaId", areaId);
        formData.append("photoType", photoType);

        const res = await fetch("/api/estimate-photos/upload", { method: "POST", body: formData });
        if (!res.ok) {
          const error = await res.json();
          throw new Error(error.error || "Failed to upload photo");
        }

        const updatedPhotos = await roofingAreaService.getPhotosForArea(areaId);
        setAreaPhotos((prev) => ({ ...prev, [areaId]: updatedPhotos }));
      } catch (error) {
        console.error("Photo upload error:", error);
        notify(`Failed to upload photo: ${error instanceof Error ? error.message : "Unknown error"}`);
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
    const newArea: Partial<RoofingArea> = {
      id: crypto.randomUUID() as UUID,
      estimateId,
      areaName: `Area ${areas.length + 1}`,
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
      tax: t.tax,
      estimatedRepairCost: calculateAreaRepairCost(t.materialCost, t.laborCost, t.tax),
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
        tax: area.tax ?? 0,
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
      async saveAll(estimateIdOverride?: UUID) {
        // SEQUENTIAL, not parallel: every area save recalculates the
        // same estimate's totals, and concurrent recalculation races.
        // Throws on the first failure so the form surfaces the error
        // and does NOT navigate away — a partial save that looked
        // successful would be the worst outcome.
        for (const area of areas) {
          await saveOneArea(area, estimateIdOverride);
        }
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
          tax: area.tax ?? 0,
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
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

  return (
    <div className="space-y-3">
      {areas.map((area, idx) => (
        /* Each area is a TINTED card with a solid header bar. Every
           area card used to be `bg-white` on a white page, so two
           adjacent areas were indistinguishable — reported live: "I
           still can't distinguish between 2 areas, both are white."
           The card now sits on `bg-muted` with its FIELDS on `bg-card`,
           inverting the usual nesting so the boundary is obvious, and
           the numbered header makes "which area am I in" readable at a
           glance while scrolling. Tokens only — no `dark:` variants,
           which key off the OS rather than this app's data-theme. */
        <div key={area.id} className={doc ? "overflow-hidden border border-[#E2E5E0] bg-white" : "overflow-hidden rounded-xl border border-primary  shadow-sm"}>
          <div
            className={`flex items-center justify-between gap-3 px-3 py-2.5 sm:px-4 cursor-pointer select-none ${doc ? "bg-[#F8F9F7]" : "bg-primary"}`}
            onClick={() => setCollapsedAreas((prev) => ({ ...prev, [area.id]: !prev[area.id] }))}
          >
            <h3 className={`flex min-w-0 items-center gap-2 font-semibold ${doc ? "text-[#1B2430]" : "text-primary-foreground"}`}>
              <span className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${doc ? "bg-[#E7F3F2] text-[#0B5F5E]" : "bg-primary-foreground/20"}`}>
                {idx + 1}
              </span>
              <span className="min-w-0 truncate break-words">{area.areaName || `Area ${idx + 1}`}</span>
            </h3>
            <div className="flex shrink-0 items-center gap-2">
              <span className={`text-xs font-semibold tabular-nums ${doc ? "text-[#1B2430]" : "text-primary-foreground/90"}`}>
                {formatMoney(calculateAreaRepairCost(area.materialCost ?? 0, area.laborCost ?? 0, area.tax ?? 0))}
              </span>
              {companyId && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSaveAreaAsTemplate(area);
                  }}
                  disabled={savingTemplateAreaIds.has(area.id)}
                  aria-label="Save as template"
                  title="Save as template"
                  className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground/80 transition-colors hover:bg-primary-foreground/15 hover:text-primary-foreground disabled:opacity-50"
                >
                  {savingTemplateAreaIds.has(area.id) ? "Saving…" : "Save as Template"}
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteArea(area.id);
                }}
                disabled={deletingAreaIds.has(area.id) || savingAreaIds.has(area.id)}
                aria-label="Delete area"
                className="shrink-0 rounded-md p-1 text-primary-foreground/80 transition-colors hover:bg-primary-foreground/15 hover:text-primary-foreground disabled:opacity-50"
              >
                <Trash2 className="size-4" />
              </button>
              <ChevronDown
                className={`size-4 shrink-0 text-primary-foreground/80 transition-transform ${collapsedAreas[area.id] ? "-rotate-90" : ""}`}
              />
            </div>
          </div>

          {!collapsedAreas[area.id] && (
          <>

  <div className="space-y-2 p-2">
  {/* Row: Title + Measurements */}
  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
    <div>
      <label className="block text-[10px] font-medium text-foreground mb-0.5">Title</label>
      <input
        type="text"
        value={area.areaName}
        onChange={(e) => handleUpdateArea(area.id, { areaName: e.target.value })}
        className={doc ? FIELD_DOC_LIGHT : INPUT_DEFAULT}
        placeholder="e.g., Front Slope"
      />
    </div>
    <div>
      <label className="block text-[10px] font-medium text-foreground mb-0.5">Measurements</label>
      <input
        type="text"
        value={area.measurements ?? ""}
        onChange={(e) => handleUpdateArea(area.id, { measurements: e.target.value })}
        className={doc ? FIELD_DOC_LIGHT : INPUT_DEFAULT}
        placeholder="e.g., 24 SQ, 12/12"
      />
    </div>
  </div>

  {/* Scope / Work Description field removed from this form per
      request — not needed per area. area.scopeItems itself is
      untouched (still read wherever it was previously set), just no
      longer editable here. */}

  {/* Notes – full width, now DISABLED */}
  <div>
    <label className="block text-[10px] font-medium text-foreground mb-0.5">Notes</label>
    <textarea
      ref={autoResizeTextarea}
      value={area.notes ?? ""}
      onChange={(e) => handleUpdateArea(area.id, { notes: e.target.value })}
      className={`${doc ? TEXTAREA_DOC : TEXTAREA_DEFAULT} disabled:opacity-60 disabled:cursor-not-allowed`}
      placeholder="Any other notes for this area"
      rows={3}
      disabled // <-- disabled as requested
    />
  </div>

  {/* ---- Repair Item (collapsible, open by default) ---- */}
  <details
    open
    className={doc ? "border border-[#E2E5E0] bg-[#F8F9F7] p-2" : "rounded-lg border border-border bg-card/50 p-2"}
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
    <summary className="text-xs font-semibold uppercase tracking-wide text-muted-foreground cursor-pointer select-none">
      Repair Item
    </summary>
    <div className="mt-2 space-y-2">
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

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Qty</label>
          <input
            type="number"
            min="0"
            step="any"
            value={area.quantity ?? 1}
            onChange={(e) => handleUpdateArea(area.id, { quantity: parseFloat(e.target.value) || 0 })}
            className={doc ? INPUT_DOC : INPUT_DEFAULT}
          />
        </div>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Unit</label>
          <select
            value={area.quantityUnit ?? ""}
            onChange={(e) => handleUpdateArea(area.id, { quantityUnit: (e.target.value || null) as RoofingAreaQuantityUnit | null })}
            className={doc ? INPUT_DOC : INPUT_DEFAULT}
          >
            <option value="">—</option>
            {ROOFING_AREA_QUANTITY_UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Material $</label>
          <input
            type="number"
            min="0"
            step="any"
            value={area.materialCost ?? 0}
            onChange={(e) => handleUpdateArea(area.id, { materialCost: parseFloat(e.target.value) || 0 })}
            className={doc ? INPUT_DOC : INPUT_DEFAULT}
          />
        </div>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Labor $</label>
          <input
            type="number"
            min="0"
            step="any"
            value={area.laborCost ?? 0}
            onChange={(e) => handleUpdateArea(area.id, { laborCost: parseFloat(e.target.value) || 0 })}
            className={doc ? INPUT_DOC : INPUT_DEFAULT}
          />
        </div>
        <div className={doc ? ROW_DOC : undefined}>
          <label className={doc ? LABEL_DOC : LABEL_DEFAULT}>Tax $</label>
          <input
            type="number"
            min="0"
            step="any"
            value={area.tax ?? 0}
            onChange={(e) => handleUpdateArea(area.id, { tax: parseFloat(e.target.value) || 0 })}
            className={doc ? INPUT_DOC : INPUT_DEFAULT}
          />
        </div>
      </div>

      <div className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-sm ${doc ? "border border-[#E2E5E0] bg-white" : "border border-border bg-card"}`}>
        <span className="text-muted-foreground">Estimated Repair Cost</span>
        <span className="font-semibold text-foreground">
          {formatMoney(calculateAreaRepairCost(area.materialCost ?? 0, area.laborCost ?? 0, area.tax ?? 0))}
        </span>
      </div>
    </div>
  </details>

  {/* ---- Line Items ---- */}
  {/* Kept mounted when hidden: the editor also loads the area items the pricing total uses. */}
  <div className={ROOFING_LINE_ITEMS_ENABLED ? undefined : "hidden"}>
  <div className={doc ? "space-y-1.5" : undefined}>
    <label className={doc ? "block text-[13px] font-semibold text-[#1B2430]" : LABEL_DEFAULT}>{doc ? (area.areaName === "General items" ? "General items" : `Area #${areas.filter((x) => x.areaName !== "General items").indexOf(area) + 1}`) : "Line Items"}</label>
    <RoofingAreaLineItemEditor
      ref={(el) => {
        lineItemEditorRefs.current[area.id] = el;
      }}
      areaId={area.id}
      companyId={area.companyId || null}
      addLabel={doc ? `Add Line Item · Area #${idx + 1}` : undefined}
      onItemsChange={(items) => onLineItemsChange?.(area.id, items)}
    />
  </div>
  </div>

  {/* ---- Photos (collapsible) ---- */}
{/* Photo section – custom collapsible with chevron */}
<div className={doc ? "border border-[#E2E5E0] bg-[#F8F9F7] p-2" : "rounded-lg border border-primary/25 bg-primary/5 p-2"}>
  {/* Header – clickable to toggle */}
  <div
    className="flex items-center justify-between cursor-pointer select-none"
    onClick={() => setPhotoOpen(prev => ({ ...prev, [area.id]: !prev[area.id] }))}
  >
    <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-primary">
      <Camera className="size-3.5 text-primary" />
      Area Photos
    </div>
    <button
      type="button"
      className="text-primary transition-transform duration-200"
      style={{ transform: photoOpen[area.id] ? 'rotate(180deg)' : 'rotate(0deg)' }}
    >
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
      </svg>
    </button>
  </div>

  {/* Content – collapses/expands */}
  <div
    className={`overflow-hidden transition-all duration-200 ease-in-out ${
      photoOpen[area.id] ? "max-h-[2000px] opacity-100 mt-2" : "max-h-0 opacity-0 mt-0"
    }`}
  >
    {(["before", "after"] as const).map((type) => (
      <div key={type} className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold capitalize text-foreground">{type}</span>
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
            className="flex items-center gap-1 rounded-md border border-primary/40 px-2 py-0.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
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
          </>
          )}
        </div>
      ))}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleAddArea}
          disabled={savingAreaIds.size > 0 || deletingAreaIds.size > 0}
          className="flex-1 rounded-lg border-2 border-dashed border-primary/50 py-2.5 text-sm font-semibold text-primary transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50"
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
            className={`rounded-lg border-2 border-dashed px-3 py-2.5 text-sm font-semibold text-muted-foreground focus:outline-none ${doc ? "border-[#C9D3CE] bg-white" : "border-input bg-card focus:border-ring"}`}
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
