"use client";

/**
 * Today: a field agent's or crew member's own jobs and events for one day.
 * Reads public.my_field_jobs, which returns only what the signed-in person
 * is on (Field agents or Employees tab of an estimate, or assigned on a
 * Calendar event). No prices anywhere. The job page, status and expenses
 * come in stage 2; for now a card links to directions.
 */

import { ticketShort } from "@/lib/fieldTicket";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import {
  addDays,
  dayOfLabel,
  isOnDay,
  itemsForDay,
  rowToFieldItem,
  toLocalDate,
  weekOf,
  withLabel,
  type FieldItem,
  type FieldItemRow,
} from "@/lib/fieldDay";
import { FIELD_STATUS_LABEL, fieldJobApi, type FieldStatus } from "@/lib/fieldJob";
import { fieldReportsApi, reportNeeded, type ReportNeed } from "@/lib/fieldReports";

const OWES_LABEL: Record<ReportNeed, string> = { not_submitted: "Not submitted", needs_changes: "Sent back" };

function directionsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function longDate(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "short" });
}

export default function TodayPage() {
  const { profile, user } = useAuth();
  const today = useMemo(() => toLocalDate(new Date()), []);
  const search = useSearchParams();
  const [day, setDay] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(search.get("day") ?? "") ? search.get("day")! : today));
  const [statuses, setStatuses] = useState<Map<string, FieldStatus>>(new Map());
  const week = useMemo(() => weekOf(day), [day]);
  const [items, setItems] = useState<FieldItem[]>([]);
  const [loadedWeek, setLoadedWeek] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Map<string, string | null>>(new Map());

  // Done jobs whose report the agent still owes the office, by estimate id.
  const [owed, setOwed] = useState<Map<string, ReportNeed>>(new Map());
  const isAgent = profile?.role === "field_lead";

  const load = useCallback(async (from: string, to: string) => {
    setError(null);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const { data, error: rpcError } = await supabase.rpc("my_field_jobs", { p_from: from, p_to: to, p_tz: tz });
    if (rpcError) {
      setError(
        rpcError.message.includes("my_field_jobs")
          ? "Your jobs can't load yet. Ask the office to finish setting this up."
          : rpcError.message
      );
      setItems([]);
    } else {
      const rows = ((data ?? []) as FieldItemRow[]).map(rowToFieldItem);
      setItems(rows);
      const api = fieldJobApi(supabase);
      const ids = [...new Set(rows.map((r) => r.estimateId).filter((x): x is string => !!x))];
      const statusesAndReports = api.dayStatuses(from, to).then(async (st) => {
        const doneIds = isAgent ? [...new Set([...st].filter(([, s]) => s === "done").map(([k]) => k.split(":")[0]))] : [];
        const reports = fieldReportsApi(supabase);
        const needs = await Promise.all(doneIds.map(async (id) => [id, reportNeeded(await reports.mine(id))] as const));
        return { st, needs };
      });
      const [{ st, needs }, tk] = await Promise.all([statusesAndReports, api.tickets(ids)]);
      setOwed(new Map(needs.filter((n): n is readonly [string, ReportNeed] => n[1] !== null)));
      setStatuses(st);
      setTickets(new Map([...tk].map(([k, v]) => [k, v.type])));
    }
    setLoadedWeek(from);
  }, [isAgent]);

  useEffect(() => {
    if (!profile) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(week[0], week[6]);
  }, [profile, week, load]);

  const myNames = [profile?.fullName ?? "", user?.email?.split("@")[0] ?? ""];
  const statusOf = (item: FieldItem): FieldStatus | null =>
    item.kind === "job" && item.estimateId ? statuses.get(`${item.estimateId}:${day}`) ?? null : null;
  /** Done on site, but the report is not with the office: stays in the open list. */
  const owes = (item: FieldItem): ReportNeed | null =>
    statusOf(item) === "done" && !item.completed && item.estimateId ? owed.get(item.estimateId) ?? null : null;
  const { open, done } = itemsForDay(
    items.map((i) => (statusOf(i) === "done" && !owes(i) ? { ...i, completed: true } : i)),
    day
  );
  const loading = loadedWeek !== week[0];
  const isToday = day === today;
  const count = open.length + done.length;

  return (
    <div className="mx-auto max-w-xl text-[var(--doc-ink)]">
      <div className="text-[13px] text-[var(--doc-muted)]">
        {profile?.fullName?.trim() && <b className="font-semibold text-[var(--doc-ink)]">{profile.fullName.trim()}</b>}
        {profile?.fullName?.trim() && " · "}
        {longDate(day)}
      </div>
      <div className="mb-3 mt-0.5 flex items-end justify-between gap-3">
        <h1 className="text-[28px] font-bold leading-none tracking-[-0.02em]">
          {isToday ? "Today" : new Date(`${day}T00:00:00`).toLocaleDateString("en-US", { weekday: "long" })}
        </h1>
        <div className="flex items-center gap-1.5">
          {!isToday && (
            <button type="button" onClick={() => setDay(today)} className="px-2 text-[13px] font-semibold text-[var(--doc-accent-strong)]">
              Today
            </button>
          )}
          <button type="button" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))} className="grid size-9 place-items-center rounded-full border border-[var(--doc-line)] bg-[var(--doc-surface)] text-lg text-[var(--doc-label)]">
            ‹
          </button>
          <button type="button" aria-label="Next day" onClick={() => setDay(addDays(day, 1))} className="grid size-9 place-items-center rounded-full border border-[var(--doc-line)] bg-[var(--doc-surface)] text-lg text-[var(--doc-label)]">
            ›
          </button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-7 gap-1" role="tablist" aria-label="Days this week">
        {week.map((d) => {
          const on = d === day;
          const has = items.some((i) => isOnDay(i, d));
          const date = new Date(`${d}T00:00:00`);
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setDay(d)}
              className={`rounded-[10px] py-1.5 text-center text-[11px] ${on ? "bg-[var(--doc-ink)] text-[var(--doc-page)]" : "text-[var(--doc-muted)]"}`}
            >
              {date.toLocaleDateString("en-US", { weekday: "short" })}
              <b className={`mt-0.5 block text-[15px] font-semibold ${on ? "" : "text-[var(--doc-ink)]"}`}>{date.getDate()}</b>
              <i className={`mx-auto mt-0.5 block size-1 rounded-full ${has ? (on ? "bg-[var(--doc-page)]" : "bg-[var(--doc-accent)]") : "bg-transparent"}`} />
            </button>
          );
        })}
      </div>

      {error && <div role="alert" className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      {loading ? (
        <div className="py-12 text-center text-sm text-[var(--doc-muted)]">Loading…</div>
      ) : count === 0 ? (
        !error && (
          <div className="border-t border-[var(--doc-line)] py-10 text-center">
            <div className="text-[15px] font-semibold">Nothing scheduled</div>
            <div className="mt-1 text-[13px] text-[var(--doc-muted)]">Jobs the office puts you on show here on their days.</div>
          </div>
        )
      ) : (
        <>
          {open.map((item) => (
            <JobCard key={`${item.kind}:${item.id}`} item={item} day={day} myNames={myNames} status={statusOf(item)} owes={owes(item)} ticket={item.estimateId ? ticketShort(tickets.get(item.estimateId)) : null} />
          ))}
          {done.length > 0 && (
            <>
              <div className="mx-0.5 mb-2 mt-4 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--doc-muted)]">Done</div>
              {done.map((item) => (
                <JobCard key={`${item.kind}:${item.id}`} item={item} day={day} myNames={myNames} status={statusOf(item)} ticket={item.estimateId ? ticketShort(tickets.get(item.estimateId)) : null} dim />
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

function JobCard({ item, day, myNames, dim, status, ticket, owes = null }: { item: FieldItem; day: string; myNames: string[]; dim?: boolean; status: FieldStatus | null; ticket?: string | null; owes?: ReportNeed | null }) {
  const when =
    item.kind === "event"
      ? item.allDay || !item.startsAt
        ? "All day"
        : timeLabel(item.startsAt)
      : dayOfLabel(item, day);
  const who = withLabel(item.crew, myNames);
  const meta = [when, who].filter(Boolean).join(" · ");
  const place = item.address || item.clientName;
  const tag = dim ? "Done" : owes ? OWES_LABEL[owes] : status ? FIELD_STATUS_LABEL[status] : item.kind === "event" ? "Visit" : "Scheduled";
  const tagStyle = owes
    ? "bg-[var(--doc-notice)] text-[var(--doc-notice-text)]"
    : status === "started" || status === "on_the_way"
      ? "bg-[var(--doc-accent-tint)] text-[var(--doc-accent-strong)]"
      : "bg-[var(--doc-tint)] text-[var(--doc-label)]";
  const href = item.kind === "job" && item.estimateId ? `/today/${item.estimateId}?day=${day}` : null;
  return (
    <div className={`relative mb-2.5 rounded-[14px] border border-[var(--doc-line)] bg-[var(--doc-surface)] p-3.5 ${dim ? "opacity-60" : ""}`}>
      {href && <Link href={href} className="absolute inset-0 rounded-[14px]" aria-label={`Open ${item.title}`} />}
      <div className="flex justify-between gap-2.5">
        <div className="min-w-0">
          {ticket && <div className="mb-0.5 text-[10.5px] font-bold tracking-[0.08em] text-[var(--doc-label)]">{ticket}</div>}
          <div className="text-[16px] font-semibold leading-tight">{item.title}</div>
          {place && <div className="mt-0.5 truncate text-[13.5px] text-[var(--doc-muted)]">{place}</div>}
        </div>
        <span className={`h-fit shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11.5px] font-semibold ${tagStyle}`}>
          {tag}
        </span>
      </div>
      {item.details && <p className="mt-2 line-clamp-3 whitespace-pre-line text-[13.5px] leading-snug text-[var(--doc-label)]">{item.details}</p>}
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--doc-line)] pt-2.5 text-[13px] text-[var(--doc-label)]">
        <span className="min-w-0 truncate">{meta}</span>
        {item.address && (
          <a href={directionsUrl(item.address)} target="_blank" rel="noopener noreferrer" className="relative z-10 -my-3 -mr-2 inline-flex min-h-11 shrink-0 items-center px-2 font-semibold text-[var(--doc-accent-strong)]">
            Directions
          </a>
        )}
      </div>
    </div>
  );
}
