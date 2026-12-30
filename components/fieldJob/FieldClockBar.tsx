"use client";

/**
 * Clock in and out on this job from the job page's action bar, using the
 * existing timesheet (TimeEntryService). Renders inline (status over a link). Shown only to
 * a login with its own employee record (crew, or a field agent who is also on payroll).
 * The state lives in useFieldClock, so the page can ask about the clock on Mark done.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/providers/AuthProvider";
import { useServices } from "@/components/providers/ServicesProvider";
import type { Employee } from "@/lib/services/employeeService";
import type { TimeEntry } from "@/lib/services/timeEntryService";
import { toLocalDate } from "@/lib/fieldDay";

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function useFieldClock(estimateId: string) {
  const { profile } = useAuth();
  const { employeeService, timeEntryService } = useServices();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [shift, setShift] = useState<TimeEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const userId = profile?.userId ?? null;
  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const emp = await employeeService.getForProfile(userId);
      setEmployee(emp);
      setShift(emp ? await timeEntryService.getOpenShift(emp.id) : null);
    } catch {
      setEmployee(null);
    }
  }, [userId, employeeService, timeEntryService]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const elsewhere = !!shift && shift.estimateId !== estimateId;

  async function act() {
    if (!employee || !profile?.companyId) return;
    setBusy(true);
    setError(null);
    try {
      // Use what the save returns: re-reading employee + shift added two more round trips per tap.
      if (shift && !elsewhere) {
        await timeEntryService.clockOut(shift.id);
        setShift(null);
      } else {
        setShift(await timeEntryService.clockIn({
          companyId: profile.companyId,
          employeeId: employee.id,
          estimateId,
          workDate: toLocalDate(new Date()),
          rate: employee.hourlyRate,
          payType: employee.payType,
          enteredBy: profile.userId,
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't save.");
      void load(); // resync, e.g. clocked in from another phone
    } finally {
      setBusy(false);
    }
  }

  return { onPayroll: !!employee && !!profile?.companyId, shift, elsewhere, busy, error, act };
}

export function FieldClockBar({ clock: { onPayroll, shift, elsewhere, busy, error, act } }: { clock: ReturnType<typeof useFieldClock> }) {
  if (!onPayroll) return null;
  const label = error ?? (elsewhere ? "On another job" : shift?.startedAt ? `In ${clock(shift.startedAt)}` : null);
  const action = elsewhere ? "Timesheet" : busy ? "…" : shift ? "Clock out" : "Clock in";
  const inner = (
    <>
      {label && <span className={`block max-w-[9rem] truncate text-[12.5px] font-normal ${error ? "text-danger" : "text-[var(--doc-muted)]"}`}>{label}</span>}
      <span className="block">{action}</span>
    </>
  );
  const cls = "flex min-h-12 shrink-0 flex-col justify-center text-left text-[14px] font-bold leading-tight text-[var(--doc-accent-strong)] disabled:opacity-60";
  return elsewhere ? (
    <Link href="/timesheets" className={cls}>{inner}</Link>
  ) : (
    <button type="button" onClick={act} disabled={busy} className={cls}>{inner}</button>
  );
}
