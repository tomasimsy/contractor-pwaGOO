"use client";

/**
 * Clock in and out on this job from the job page, using the existing
 * timesheet (TimeEntryService). Shown only to a login with its own
 * employee record (crew, or a field agent who is also on payroll).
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

export function FieldClockBar({ estimateId }: { estimateId: string }) {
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

  if (!employee || !profile?.companyId) return null;
  const elsewhere = shift && shift.estimateId !== estimateId;

  async function act() {
    if (!employee || !profile?.companyId) return;
    setBusy(true);
    setError(null);
    try {
      if (shift && !elsewhere) {
        await timeEntryService.clockOut(shift.id);
      } else {
        await timeEntryService.clockIn({
          companyId: profile.companyId,
          employeeId: employee.id,
          estimateId,
          workDate: toLocalDate(new Date()),
          rate: employee.hourlyRate,
          payType: employee.payType,
          enteredBy: profile.userId,
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sticky bottom-[calc(56px+env(safe-area-inset-bottom))] z-30 mt-3 lg:bottom-4">
      {error && <div role="alert" className="mb-1.5 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}
      <div className="flex items-center justify-between gap-3 rounded-[14px] bg-[var(--doc-ink)] px-4 py-2.5 text-[var(--doc-page)] shadow-[0_6px_20px_rgba(0,0,0,0.18)]">
        <span className="min-w-0 truncate text-[13.5px]">
          {elsewhere ? "Clocked in on another job" : shift?.startedAt ? `You clocked in ${clock(shift.startedAt)}` : "Not clocked in"}
        </span>
        {elsewhere ? (
          <Link href="/timesheets" className="shrink-0 text-[14px] font-semibold underline-offset-2 hover:underline">
            Timesheet
          </Link>
        ) : (
          <button
            type="button"
            onClick={act}
            disabled={busy}
            className="min-h-10 shrink-0 rounded-[10px] bg-[var(--doc-page)] px-4 text-[14px] font-semibold text-[var(--doc-ink)] disabled:opacity-60"
          >
            {busy ? "…" : shift ? "Clock out" : "Clock in"}
          </button>
        )}
      </div>
    </div>
  );
}
