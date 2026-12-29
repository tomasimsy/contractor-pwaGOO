/**
 * The field job page's data: thin wrappers over the field_job_* RPCs
 * (supabase/migrations/20261217090000_field_jobs_stage2.sql). Every RPC
 * checks that the caller is on the job and returns no prices.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { compressImageForUpload } from "@/lib/imageResize";
import type { WriteUpContext } from "@/lib/fieldReports/jobContext";

export type FieldStatus = "on_the_way" | "started" | "done";

export const FIELD_STATUSES: Array<{ key: FieldStatus; label: string }> = [
  { key: "on_the_way", label: "On the way" },
  { key: "started", label: "Started" },
  { key: "done", label: "Done" },
];

export const FIELD_STATUS_LABEL: Record<FieldStatus, string> = {
  on_the_way: "On the way",
  started: "Started",
  done: "Done",
};

export const EXPENSE_CATEGORIES = [
  { key: "materials", label: "Materials" },
  { key: "fuel", label: "Fuel" },
  { key: "dump_fee", label: "Dump fee" },
  { key: "tools", label: "Tools" },
  { key: "other", label: "Other" },
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["key"];

export interface FieldJob {
  estimateId: string;
  projectId: string | null;
  title: string;
  projectName: string | null;
  clientName: string | null;
  clientPhone: string | null;
  address: string | null;
  startDate: string | null;
  endDate: string | null;
  details: string | null;
  crew: string[];
  status: FieldStatus | null;
  statusAt: string | null;
  statusBy: string | null;
  canAddExpense: boolean;
  /** Who put the signed-in person on this job. Null until the field_assigned_by migration runs. */
  assignedBy: string | null;
}

export interface FieldNote {
  id: string;
  body: string;
  author: string;
  createdAt: string;
  mine: boolean;
}

export interface FieldPhoto {
  id: string;
  storagePath: string;
  photoType: "before" | "after";
  createdAt: string;
  defectId: string | null;
}

export type PhotoTag = "before" | "after";

export interface FieldDefect {
  id: string;
  title: string;
  found: string | null;
  corrected: string | null;
  createdAt: string;
}

export interface FieldExpense {
  id: string;
  description: string | null;
  category: string | null;
  amount: number;
  paidBy: string;
  receiptUrl: string | null;
  createdAt: string;
}

function fail(message: string): never {
  throw new Error(message.includes("field_job") ? "This needs the latest database update. Ask the office." : message);
}

export interface FieldSheet {
  estimateNumber: string | null;
  body: string;
  rates: unknown;
  updatedAt: string | null;
  updatedByName: string | null;
  /** Field agents edit the sheet; crew get it read-only, money lines removed by the database. */
  canEdit: boolean;
}

/** Thrown by saveSheet when someone else saved the sheet since it was loaded. */
export class SheetConflictError extends Error {
  constructor() {
    super("Someone else changed this sheet.");
  }
}

export function fieldJobApi(supabase: SupabaseClient) {
  return {
    /** The job's shorthand sheet. Null when the field_job_sheets migration hasn't run. */
    async sheet(estimateId: string): Promise<FieldSheet | null> {
      const { data, error } = await supabase.rpc("field_job_sheet", { p_estimate_id: estimateId });
      if (error) return null;
      const r = (data as Array<Record<string, unknown>> | null)?.[0];
      if (!r) return null;
      return {
        estimateNumber: (r.estimate_number as string) ?? null,
        body: (r.body as string) ?? "",
        rates: r.rates ?? null,
        updatedAt: (r.updated_at as string) ?? null,
        updatedByName: (r.updated_by_name as string) ?? null,
        canEdit: !!r.can_edit,
      };
    },

    /** Saves the sheet; returns the new updated_at. Throws SheetConflictError on a stale expectedUpdatedAt. */
    async saveSheet(estimateId: string, body: string, rates: object, expectedUpdatedAt: string | null): Promise<string> {
      const { data, error } = await supabase.rpc("field_job_save_sheet", {
        p_estimate_id: estimateId,
        p_body: body,
        p_rates: rates,
        p_expected_updated_at: expectedUpdatedAt,
      });
      if (error) {
        if (error.message.includes("sheet_conflict")) throw new SheetConflictError();
        fail(error.message);
      }
      return data as string;
    },

    async job(estimateId: string, day: string): Promise<FieldJob | null> {
      const { data, error } = await supabase.rpc("field_job", { p_estimate_id: estimateId, p_day: day });
      if (error) fail(error.message);
      const r = (data as Array<Record<string, unknown>> | null)?.[0];
      if (!r) return null;
      return {
        estimateId: r.estimate_id as string,
        projectId: (r.project_id as string) ?? null,
        title: (r.title as string) || "Job",
        projectName: (r.project_name as string) ?? null,
        clientName: (r.client_name as string) ?? null,
        clientPhone: (r.client_phone as string) ?? null,
        address: (r.address as string) ?? null,
        startDate: (r.start_date as string) ?? null,
        endDate: (r.end_date as string) ?? null,
        details: (r.details as string) ?? null,
        crew: (r.crew as string[]) ?? [],
        status: (r.status as FieldStatus) ?? null,
        statusAt: (r.status_at as string) ?? null,
        statusBy: (r.status_by as string) ?? null,
        canAddExpense: !!r.can_add_expense,
        assignedBy: (r.assigned_by as string) ?? null,
      };
    },

    async setStatus(estimateId: string, day: string, status: FieldStatus): Promise<void> {
      const { error } = await supabase.rpc("field_job_set_status", { p_estimate_id: estimateId, p_day: day, p_status: status });
      if (error) fail(error.message);
    },

    /** Visit type per job (Service / Field bid / Inspection) plus the inspection fine print. Quiet before the migration runs. */
    async tickets(estimateIds: string[]): Promise<Map<string, { type: string | null; disclaimer: string | null }>> {
      const out = new Map<string, { type: string | null; disclaimer: string | null }>();
      if (!estimateIds.length) return out;
      const { data, error } = await supabase.rpc("field_job_tickets", { p_estimate_ids: estimateIds });
      if (error) return out;
      for (const r of (data ?? []) as Array<{ estimate_id: string; ticket_type: string | null; disclaimer: string | null }>) {
        out.set(r.estimate_id, { type: r.ticket_type, disclaimer: r.disclaimer });
      }
      return out;
    },

    async dayStatuses(from: string, to: string): Promise<Map<string, FieldStatus>> {
      const { data, error } = await supabase.rpc("my_field_day_status", { p_from: from, p_to: to });
      // Older databases: no statuses yet, not an error for the Today screen.
      if (error) return new Map();
      return new Map(
        ((data ?? []) as Array<{ estimate_id: string; work_date: string; status: FieldStatus }>).map((r) => [`${r.estimate_id}:${r.work_date}`, r.status])
      );
    },

    async notes(estimateId: string): Promise<FieldNote[]> {
      const { data, error } = await supabase.rpc("field_job_notes", { p_estimate_id: estimateId });
      if (error) fail(error.message);
      return ((data ?? []) as Array<{ id: string; body: string; author: string | null; created_at: string; mine: boolean | null }>).map((r) => ({
        id: r.id,
        body: r.body,
        author: r.author ?? "Someone",
        createdAt: r.created_at,
        mine: !!r.mine,
      }));
    },

    async addNote(estimateId: string, body: string): Promise<void> {
      const { error } = await supabase.rpc("field_job_add_note", { p_estimate_id: estimateId, p_body: body });
      if (error) fail(error.message);
    },

    async photos(estimateId: string): Promise<FieldPhoto[]> {
      const { data, error } = await supabase.rpc("field_job_photos", { p_estimate_id: estimateId });
      if (error) fail(error.message);
      return ((data ?? []) as Array<{ id: string; storage_path: string; photo_type: "before" | "after"; created_at: string; defect_id?: string | null }>).map((r) => ({
        id: r.id,
        storagePath: r.storage_path,
        photoType: r.photo_type,
        createdAt: r.created_at,
        defectId: r.defect_id ?? null,
      }));
    },

    /** The field agent always picks the tag: it decides where the photo shows (estimate page, PDF, portal, report). */
    async addPhoto(estimateId: string, file: File, photoType: PhotoTag, defectId: string | null = null): Promise<void> {
      // Phone photos are 8-12 MB: shrink first so uploads are quick on mobile data and stay under the 4.5 MB request cap.
      const { storagePath } = await upload(estimateId, "photo", await compressImageForUpload(file));
      const { error } = await supabase.rpc("field_job_add_photo", {
        p_estimate_id: estimateId,
        p_storage_path: storagePath,
        p_photo_type: photoType,
        p_defect_id: defectId,
      });
      if (error) fail(error.message);
    },

    async setPhotoType(photoId: string, photoType: PhotoTag): Promise<void> {
      const { error } = await supabase.rpc("field_job_set_photo_type", { p_photo_id: photoId, p_photo_type: photoType });
      if (error) fail(error.message);
    },

    async defects(estimateId: string): Promise<FieldDefect[]> {
      const { data, error } = await supabase.rpc("field_job_defects", { p_estimate_id: estimateId });
      // Database without the defects migration yet: show none.
      if (error) return [];
      return ((data ?? []) as Array<{ id: string; title: string; found: string | null; corrected: string | null; created_at: string }>).map((r) => ({
        id: r.id,
        title: r.title,
        found: r.found,
        corrected: r.corrected,
        createdAt: r.created_at,
      }));
    },

    async saveDefect(estimateId: string, d: { id: string | null; title: string; found: string; corrected: string }): Promise<string> {
      const { data, error } = await supabase.rpc("field_job_save_defect", {
        p_estimate_id: estimateId,
        p_id: d.id,
        p_title: d.title,
        p_found: d.found,
        p_corrected: d.corrected,
      });
      if (error) fail(error.message);
      return data as string;
    },

    /** An AI draft of the defect's wording (lib/fieldReports/writeUp.ts). Saves nothing. */
    async writeUpDefect(estimateId: string, d: { title: string; found: string; corrected: string }, service: boolean, context: WriteUpContext): Promise<{ title: string; found: string; corrected: string }> {
      if (!navigator.onLine) throw new Error("No signal. Use saved wording, or write it up later.");
      const res = await fetch("/api/field-jobs/write-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimateId, title: d.title, found: d.found, corrected: d.corrected, service, context }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Couldn't write that up. Try again, or type it in.");
      return body;
    },

    async deleteDefect(estimateId: string, id: string): Promise<void> {
      const { error } = await supabase.rpc("field_job_delete_defect", { p_estimate_id: estimateId, p_id: id });
      if (error) fail(error.message);
    },

    async expenses(estimateId: string): Promise<FieldExpense[]> {
      const { data, error } = await supabase.rpc("field_job_expenses", { p_estimate_id: estimateId });
      if (error) fail(error.message);
      return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: r.id as string,
        description: (r.description as string) ?? null,
        category: (r.category as string) ?? null,
        amount: Number(r.amount),
        paidBy: (r.paid_by as string) ?? "company",
        receiptUrl: (r.receipt_url as string) ?? null,
        createdAt: r.created_at as string,
      }));
    },

    async addExpense(input: {
      estimateId: string;
      amount: number;
      category: ExpenseCategory;
      description: string;
      paidBy: "company" | "me";
      receipt: File | null;
    }): Promise<void> {
      const receipt = input.receipt ? await upload(input.estimateId, "receipt", input.receipt) : null;
      const { error } = await supabase.rpc("field_job_add_expense", {
        p_estimate_id: input.estimateId,
        p_amount: input.amount,
        p_category: input.category,
        p_description: input.description,
        p_paid_by: input.paidBy,
        p_receipt_url: receipt?.url ?? null,
        p_receipt_path: receipt?.storagePath ?? null,
        p_receipt_name: receipt?.fileName ?? null,
      });
      if (error) fail(error.message);
    },

    /** Change one of the caller's own expenses on this job. A null
     * category or paidBy keeps the stored value. receipt: a new file
     * replaces the stored one; removeReceipt clears it. */
    async updateExpense(input: {
      estimateId: string;
      expenseId: string;
      amount: number;
      category: ExpenseCategory | null;
      description: string;
      paidBy: "company" | "me" | null;
      receipt: File | null;
      removeReceipt: boolean;
    }): Promise<void> {
      const receipt = input.receipt ? await upload(input.estimateId, "receipt", input.receipt) : null;
      const { error } = await supabase.rpc("field_job_update_expense", {
        p_expense_id: input.expenseId,
        p_amount: input.amount,
        p_category: input.category,
        p_description: input.description,
        p_paid_by: input.paidBy,
        p_receipt_url: receipt?.url ?? null,
        p_receipt_path: receipt?.storagePath ?? null,
        p_receipt_name: receipt?.fileName ?? null,
        p_remove_receipt: !receipt && input.removeReceipt,
      });
      if (error) fail(error.message);
    },

    /** Delete one of the caller's own expenses (soft delete; the office can restore it). */
    async deleteExpense(expenseId: string): Promise<void> {
      const { error } = await supabase.rpc("field_job_delete_expense", { p_expense_id: expenseId });
      if (error) fail(error.message);
    },
  };
}

async function upload(estimateId: string, kind: "photo" | "receipt", file: File): Promise<{ storagePath: string; url?: string; fileName?: string }> {
  const form = new FormData();
  form.append("file", file);
  form.append("estimateId", estimateId);
  form.append("kind", kind);
  const res = await fetch("/api/field-jobs/upload", { method: "POST", body: form });
  const body = (await res.json().catch(() => ({}))) as { storagePath?: string; url?: string; fileName?: string; error?: string };
  if (!res.ok || !body.storagePath) throw new Error(body.error ?? "Upload failed.");
  return { storagePath: body.storagePath, url: body.url, fileName: body.fileName };
}

export function fieldPhotoUrl(estimateId: string, storagePath: string): string {
  return `/api/field-jobs/photo?estimateId=${encodeURIComponent(estimateId)}&path=${encodeURIComponent(storagePath)}`;
}

/** Parses "86.40", "$86.40", "86,40" into a positive amount, or null. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[$\s]/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n > 0 ? Math.round(n * 100) / 100 : null;
}
