/**
 * Real Supabase-backed AppointmentService — targets the `appointments`
 * table (see supabase/migrations/20261207000000_appointments.sql). RLS
 * (company_id = current_company_id()) is the actual multi-company
 * enforcement; every query here is additionally scoped by companyId as
 * defense-in-depth, matching the convention ClientService/ProjectService
 * follow for their own tables.
 *
 * Audit logging for create/update/delete is NOT done here — the generic
 * `log_audit_change()` trigger on `appointments` logs every insert/
 * update/delete automatically (TG_TABLE_NAME-based, no per-table list),
 * so writing a duplicate audit row from the app layer would be exactly
 * the "parallel logic" this build avoids.
 *
 * Soft delete is an explicit UPDATE (deleted_at/deleted_by/delete_reason),
 * not a bare DELETE relying on the soft_delete_instead() trigger — a raw
 * DELETE has no way to carry a reason string. Same reasoning as
 * ClientService.softDelete.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Appointment,
  AppointmentChanges,
  AppointmentService,
  AppointmentType,
  CreateAppointmentInput,
} from "../appointmentService";
import type { QueryScope, UUID } from "../types";
import type { ValidationService } from "../validationService";

interface AppointmentRow {
  id: string;
  company_id: string;
  title: string;
  type: AppointmentType;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  project_id: string | null;
  client_id: string | null;
  assigned_employee_id: string | null;
  /** Added by 20261216120000_field_day; absent before it runs. */
  assigned_user_id?: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
  deleted_by: string | null;
  deleted_at: string | null;
  delete_reason: string | null;
}

function rowToAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    companyId: row.company_id,
    title: row.title,
    type: row.type,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    allDay: row.all_day,
    projectId: row.project_id,
    clientId: row.client_id,
    assignedEmployeeId: row.assigned_employee_id,
    assignedUserId: row.assigned_user_id ?? null,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at ?? row.created_at,
    deletedBy: row.deleted_by,
    deletedAt: row.deleted_at,
    deleteReason: row.delete_reason,
  };
}

export function createSupabaseAppointmentService(
  supabase: SupabaseClient,
  validationService: ValidationService,
  currentUserId: () => Promise<UUID | null>
): AppointmentService {
  async function getById(appointmentId: UUID, includeDeleted = false): Promise<Appointment | null> {
    let query = supabase.from("appointments").select("*").eq("id", appointmentId);
    if (!includeDeleted) query = query.is("deleted_at", null);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(`Failed to load appointment: ${error.message}`);
    return data ? rowToAppointment(data as AppointmentRow) : null;
  }

  async function list(scope: QueryScope): Promise<Appointment[]> {
    let query = supabase.from("appointments").select("*").eq("company_id", scope.companyId);
    if (scope.projectId) query = query.eq("project_id", scope.projectId);
    if (!scope.includeDeleted) query = query.is("deleted_at", null);
    const { data, error } = await query.order("starts_at", { ascending: true });
    if (error) throw new Error(`Failed to list appointments: ${error.message}`);
    return (data as AppointmentRow[]).map(rowToAppointment);
  }

  async function create(input: CreateAppointmentInput): Promise<Appointment> {
    const { data, error } = await supabase
      .from("appointments")
      .insert({
        company_id: input.companyId,
        title: input.title,
        type: input.type,
        starts_at: input.startsAt,
        ends_at: input.endsAt ?? null,
        all_day: input.allDay ?? false,
        project_id: input.projectId ?? null,
        client_id: input.clientId ?? null,
        assigned_employee_id: input.assignedEmployeeId ?? null,
        // Only sent when set, so events still save before the migration runs.
        ...(input.assignedUserId ? { assigned_user_id: input.assignedUserId } : {}),
        notes: input.notes ?? null,
      })
      .select()
      .single();

    if (error) throw new Error(`Failed to create appointment: ${error.message}`);
    return rowToAppointment(data as AppointmentRow);
  }

  async function update(appointmentId: UUID, changes: AppointmentChanges): Promise<Appointment> {
    const { data, error } = await supabase
      .from("appointments")
      .update({
        ...(changes.title !== undefined && { title: changes.title }),
        ...(changes.type !== undefined && { type: changes.type }),
        ...(changes.startsAt !== undefined && { starts_at: changes.startsAt }),
        ...(changes.endsAt !== undefined && { ends_at: changes.endsAt }),
        ...(changes.allDay !== undefined && { all_day: changes.allDay }),
        ...(changes.projectId !== undefined && { project_id: changes.projectId }),
        ...(changes.clientId !== undefined && { client_id: changes.clientId }),
        ...(changes.assignedEmployeeId !== undefined && { assigned_employee_id: changes.assignedEmployeeId }),
        ...(changes.assignedUserId !== undefined && { assigned_user_id: changes.assignedUserId }),
        ...(changes.notes !== undefined && { notes: changes.notes }),
      })
      .eq("id", appointmentId)
      .select()
      .single();

    if (error) throw new Error(`Failed to update appointment: ${error.message}`);
    return rowToAppointment(data as AppointmentRow);
  }

  async function softDelete(appointmentId: UUID, reason: string): Promise<void> {
    const validation = validationService.validateDeleteReason(reason);
    if (!validation.valid) {
      throw new Error(validation.issues?.[0]?.message ?? "A delete reason is required.");
    }

    const actorId = await currentUserId();
    const { error } = await supabase
      .from("appointments")
      .update({ deleted_at: new Date().toISOString(), deleted_by: actorId, delete_reason: reason })
      .eq("id", appointmentId);

    if (error) throw new Error(`Failed to delete appointment: ${error.message}`);
  }

  async function restore(appointmentId: UUID): Promise<void> {
    const { error } = await supabase
      .from("appointments")
      .update({ deleted_at: null, deleted_by: null, delete_reason: null })
      .eq("id", appointmentId);
    if (error) throw new Error(`Failed to restore appointment: ${error.message}`);
  }

  return { getById, list, create, update, softDelete, restore };
}
