/**
 * Layer 2 — owns `appointments`, the standalone calendar events
 * (site visits, inspections, meetings) that are NOT full jobs. A job
 * lives in `projects`; this is everything else that belongs on the
 * Calendar. No financial math lives here and nothing in FinancialEngine
 * reads it — an appointment is a schedule entry, never a cost or revenue
 * event. Structurally this mirrors ClientService/ProjectService exactly
 * (same soft-delete/restore/includeDeleted contract, same company
 * scoping), because it has no extra lifecycle of its own to model.
 */
import type { UUID, AuditedEntity, QueryScope, ISODateTime } from "./types";

export type AppointmentType = "site_visit" | "inspection" | "meeting" | "other";

export const APPOINTMENT_TYPES: AppointmentType[] = [
  "site_visit",
  "inspection",
  "meeting",
  "other",
];

export const APPOINTMENT_TYPE_LABEL: Record<AppointmentType, string> = {
  site_visit: "Site visit",
  inspection: "Inspection",
  meeting: "Meeting",
  other: "Other",
};

export interface Appointment extends AuditedEntity {
  title: string;
  type: AppointmentType;
  /** Start instant (timestamptz). For an all-day event only its local
   * date is meaningful. */
  startsAt: ISODateTime;
  /** End instant (timestamptz), or null for a point-in-time / single-day
   * event. Never earlier than `startsAt` (DB CHECK enforces it). */
  endsAt: ISODateTime | null;
  /** When true the time-of-day part is not meaningful — the calendar
   * renders it as an all-day event. */
  allDay: boolean;
  /** Optional link to the job this event is about. */
  projectId: UUID | null;
  /** Optional link to the client this event is about. */
  clientId: UUID | null;
  /** Optional crew member the event is assigned to (see EmployeeService). */
  assignedEmployeeId: UUID | null;
  /** Optional field agent (a login) the event is assigned to. Shows on
   * their Today screen. Null until the field-day migration has run. */
  assignedUserId: UUID | null;
  notes: string | null;
}

export interface CreateAppointmentInput {
  companyId: UUID;
  title: string;
  type: AppointmentType;
  startsAt: ISODateTime;
  endsAt?: ISODateTime | null;
  allDay?: boolean;
  projectId?: UUID | null;
  clientId?: UUID | null;
  assignedEmployeeId?: UUID | null;
  assignedUserId?: UUID | null;
  notes?: string | null;
}

/** The mutable fields — everything except identity/audit columns. */
export type AppointmentChanges = Partial<
  Pick<
    Appointment,
    | "title"
    | "type"
    | "startsAt"
    | "endsAt"
    | "allDay"
    | "projectId"
    | "clientId"
    | "assignedEmployeeId"
    | "assignedUserId"
    | "notes"
  >
>;

export interface AppointmentService {
  /** `includeDeleted` (default false) — same contract as
   * ProjectService/ClientService.getById: a soft-deleted appointment is
   * "not found" for direct fetch/edit purposes. */
  getById(appointmentId: UUID, includeDeleted?: boolean): Promise<Appointment | null>;
  list(scope: QueryScope): Promise<Appointment[]>;
  create(input: CreateAppointmentInput): Promise<Appointment>;
  update(appointmentId: UUID, changes: AppointmentChanges): Promise<Appointment>;

  /** Required-reason enforcement via ValidationService.validateDeleteReason
   * — same discipline as ProjectService/ClientService.softDelete. */
  softDelete(appointmentId: UUID, reason: string): Promise<void>;
  restore(appointmentId: UUID): Promise<void>;
}
