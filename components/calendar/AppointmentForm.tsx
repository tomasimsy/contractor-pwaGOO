"use client";

import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useServices } from "@/components/providers/ServicesProvider";
import {
  APPOINTMENT_TYPES,
  APPOINTMENT_TYPE_LABEL,
  type Appointment,
  type AppointmentType,
} from "@/lib/services/appointmentService";
import { toISO, timeInputValue } from "./appointmentMeta";
import { localDateOf } from "./appointmentMeta";

const FIELD =
  "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";
const LABEL = "mb-1 block text-xs font-medium text-foreground";

interface Option {
  id: string;
  name: string;
}

/**
 * Create / edit a standalone calendar event. Self-contained: it owns its
 * field state and writes through AppointmentService. Delete is delegated
 * to the parent (`onDelete`) so the required-reason confirm + calendar
 * reload live in one place with the rest of the page's data flow.
 */
export function AppointmentForm({
  open,
  onClose,
  onSaved,
  appointment,
  initialDate,
  companyId,
  projects,
  clients,
  employees,
  fieldAgents = [],
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** The event being edited, or null to create a new one. */
  appointment: Appointment | null;
  /** YYYY-MM-DD to prefill when creating (e.g. the clicked day). */
  initialDate?: string;
  companyId: string;
  projects: Option[];
  clients: Option[];
  employees: Option[];
  /** Logins who go to jobs; listed above crew in "Assigned to". */
  fieldAgents?: Option[];
  onDelete?: (appointmentId: string) => void;
}) {
  const { appointmentService } = useServices();

  const [title, setTitle] = useState("");
  const [type, setType] = useState<AppointmentType>("site_visit");
  const [allDay, setAllDay] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("");
  const [projectId, setProjectId] = useState("");
  const [clientId, setClientId] = useState("");
  // "u:<profile id>" for a field agent, "e:<employee id>" for crew, "" for nobody.
  const [assignee, setAssignee] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEdit = appointment !== null;
  const today = useMemo(() => new Date().toLocaleDateString("en-CA"), []);

  // Hydrate the form whenever it opens (for either a fresh create or the
  // event being edited).
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    setSaving(false);
    if (appointment) {
      setTitle(appointment.title);
      setType(appointment.type);
      setAllDay(appointment.allDay);
      setStartDate(localDateOf(appointment.startsAt));
      setStartTime(appointment.allDay ? "09:00" : timeInputValue(appointment.startsAt));
      setEndDate(appointment.endsAt ? localDateOf(appointment.endsAt) : "");
      setEndTime(appointment.endsAt && !appointment.allDay ? timeInputValue(appointment.endsAt) : "");
      setProjectId(appointment.projectId ?? "");
      setClientId(appointment.clientId ?? "");
      setAssignee(
        appointment.assignedUserId ? `u:${appointment.assignedUserId}` : appointment.assignedEmployeeId ? `e:${appointment.assignedEmployeeId}` : ""
      );
      setNotes(appointment.notes ?? "");
    } else {
      setTitle("");
      setType("site_visit");
      setAllDay(false);
      setStartDate(initialDate ?? today);
      setStartTime("09:00");
      setEndDate("");
      setEndTime("");
      setProjectId("");
      setClientId("");
      setAssignee("");
      setNotes("");
    }
  }, [open, appointment, initialDate, today]);

  function buildTimes(): { startsAt: string; endsAt: string | null } {
    if (allDay) {
      const startsAt = toISO(startDate, "00:00");
      const endsAt = endDate && endDate > startDate ? toISO(endDate, "00:00") : null;
      return { startsAt, endsAt };
    }
    const startsAt = toISO(startDate, startTime || "09:00");
    const endDateEff = endDate || startDate;
    let endsAt: string | null = null;
    if (endTime) endsAt = toISO(endDateEff, endTime);
    else if (endDate && endDate !== startDate) endsAt = toISO(endDate, startTime || "09:00");
    return { startsAt, endsAt };
  }

  async function handleSave() {
    if (!title.trim()) {
      setError("Give the event a title.");
      return;
    }
    if (!startDate) {
      setError("Pick a date.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { startsAt, endsAt } = buildTimes();
      const common = {
        title: title.trim(),
        type,
        startsAt,
        endsAt,
        allDay,
        projectId: projectId || null,
        clientId: clientId || null,
        assignedEmployeeId: assignee.startsWith("e:") ? assignee.slice(2) : null,
        // Left out when nobody is or was a field agent, so saving works
        // before the field-day migration adds the column.
        ...(assignee.startsWith("u:") || appointment?.assignedUserId
          ? { assignedUserId: assignee.startsWith("u:") ? assignee.slice(2) : null }
          : {}),
        notes: notes.trim() ? notes.trim() : null,
      };
      if (appointment) {
        await appointmentService.update(appointment.id, common);
      } else {
        await appointmentService.create({ companyId, ...common });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the event.");
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? "Edit event" : "New event"}>
      <div className="space-y-4">
        {error && (
          <div className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
        )}

        <div>
          <label className={LABEL} htmlFor="appt-title">Title</label>
          <input
            id="appt-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Roof inspection at 14 Oak St"
            className={FIELD}
            autoFocus
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="appt-type">Type</label>
            <select id="appt-type" value={type} onChange={(e) => setType(e.target.value as AppointmentType)} className={FIELD}>
              {APPOINTMENT_TYPES.map((t) => (
                <option key={t} value={t}>{APPOINTMENT_TYPE_LABEL[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="appt-assignee">Assigned to</label>
            <select id="appt-assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)} className={FIELD}>
              <option value="">Unassigned</option>
              {fieldAgents.length > 0 ? (
                <>
                  <optgroup label="Field agents">
                    {fieldAgents.map((a) => (
                      <option key={a.id} value={`u:${a.id}`}>{a.name}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Crew">
                    {employees.map((e) => (
                      <option key={e.id} value={`e:${e.id}`}>{e.name}</option>
                    ))}
                  </optgroup>
                </>
              ) : (
                employees.map((e) => (
                  <option key={e.id} value={`e:${e.id}`}>{e.name}</option>
                ))
              )}
            </select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="size-4 rounded border-input" />
          All day
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="appt-start-date">Date</label>
            <input id="appt-start-date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={FIELD} />
          </div>
          {!allDay && (
            <div>
              <label className={LABEL} htmlFor="appt-start-time">Start time</label>
              <input id="appt-start-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={FIELD} />
            </div>
          )}
          <div>
            <label className={LABEL} htmlFor="appt-end-date">End date <span className="font-normal text-muted-foreground">(optional)</span></label>
            <input id="appt-end-date" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className={FIELD} />
          </div>
          {!allDay && (
            <div>
              <label className={LABEL} htmlFor="appt-end-time">End time <span className="font-normal text-muted-foreground">(optional)</span></label>
              <input id="appt-end-time" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={FIELD} />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="appt-project">Linked job <span className="font-normal text-muted-foreground">(optional)</span></label>
            <select id="appt-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={FIELD}>
              <option value="">None</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="appt-client">Linked client <span className="font-normal text-muted-foreground">(optional)</span></label>
            <select id="appt-client" value={clientId} onChange={(e) => setClientId(e.target.value)} className={FIELD}>
              <option value="">None</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={LABEL} htmlFor="appt-notes">Notes <span className="font-normal text-muted-foreground">(optional)</span></label>
          <textarea
            id="appt-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div>
            {isEdit && onDelete && (
              <Button variant="danger" onClick={() => onDelete(appointment!.id)} disabled={saving}>
                Delete
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button variant="primary" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : isEdit ? "Save changes" : "Create event"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
