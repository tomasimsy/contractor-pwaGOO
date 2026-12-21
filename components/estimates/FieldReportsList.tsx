"use client";

/**
 * Field reports tab on the Estimates list: every field ticket and what it
 * waits on. Office only. No prices. Default view: Submitted, oldest first.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { ticketShort, FIELD_TICKET_TYPES } from "@/lib/fieldTicket";
import { fieldReportsApi, REPORT_STATUS_LABEL, type FieldReportRow, type ReportStatus } from "@/lib/fieldReports";
import { notifyFieldReport } from "@/lib/fieldReports/notify";

const STATUS_TEXT: Record<ReportStatus, string> = {
  scheduled: "text-emerald-700/60",
  in_progress: "text-amber-700",
  submitted: "text-emerald-800 font-semibold",
  needs_changes: "text-rose-700 font-semibold",
  sent: "text-emerald-600/60",
};

function href(r: FieldReportRow) {
  return r.estimateType === "roofing" ? `/estimates-roof/${r.estimateId}` : `/estimates/${r.estimateId}`;
}

function shortDate(d: string | null) {
  if (!d) return "—";
  const dt = d.length === 10 ? new Date(`${d}T12:00:00`) : new Date(d);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function dateTime(d: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function FieldReportsList({ search }: { search: string }) {
  const api = useMemo(() => fieldReportsApi(supabase), []);
  const [rows, setRows] = useState<FieldReportRow[] | null | undefined>(undefined);
  const [status, setStatus] = useState<ReportStatus | "all">("submitted");
  const [type, setType] = useState<string>("all");
  const [returning, setReturning] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => setRows(await api.list()), [api]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      setReturning(null);
      setNote("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save.");
    } finally {
      setBusy(null);
    }
  }

  if (rows === undefined) return <div className="py-12 text-center text-xs sm:text-sm text-emerald-600/60">Loading…</div>;
  if (rows === null) {
    return <div className="py-12 text-center text-xs sm:text-sm text-emerald-700/70">Field reports need the field_reports database update first.</div>;
  }

  const counts = rows.reduce<Record<string, number>>((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
  const q = search.toLowerCase();
  const shown = rows
    .filter((r) => status === "all" || r.status === status)
    .filter((r) => type === "all" || r.ticketType === type)
    .filter((r) => !q || [r.title, r.clientName, r.address, r.estimateNumber, ...r.agents].some((v) => v?.toLowerCase().includes(q)))
    .sort((a, b) =>
      status === "submitted"
        ? (a.submittedAt ?? "").localeCompare(b.submittedAt ?? "")
        : (b.visitDate ?? "").localeCompare(a.visitDate ?? ""),
    );

  const statuses: Array<ReportStatus | "all"> = ["submitted", "needs_changes", "in_progress", "scheduled", "sent", "all"];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-emerald-200/60 pb-2 text-[11px] sm:text-xs">
        {statuses.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`min-h-8 font-semibold ${status === s ? "text-emerald-900 underline decoration-2 underline-offset-[6px]" : "text-emerald-700/70 hover:text-emerald-900"}`}
          >
            {s === "all" ? "All" : REPORT_STATUS_LABEL[s]}
            <span className="ml-1 tabular-nums text-emerald-600/60">{s === "all" ? rows.length : counts[s] ?? 0}</span>
          </button>
        ))}
        <select
          value={type}
          onChange={(e) => setType(e.target.value)}
          aria-label="Ticket type"
          className="ml-auto h-7 rounded-lg border border-emerald-200 bg-white px-1 text-[11px] sm:text-xs text-emerald-900"
        >
          <option value="all">All visit types</option>
          {FIELD_TICKET_TYPES.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
      </div>

      {error && <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      {shown.length === 0 ? (
        <div className="py-10 text-center text-xs sm:text-sm text-emerald-700/60">
          {status === "submitted" ? "No reports waiting on the office." : "Nothing in this view."}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-emerald-200/60 bg-white">
          <div className="hidden grid-cols-[minmax(0,2.2fr)_70px_minmax(0,1fr)_70px_60px_110px_120px_minmax(150px,auto)] gap-3 border-b border-emerald-200/60 bg-emerald-50/60 px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-emerald-800 md:grid">
            <div>Job</div><div>Type</div><div>Field agent</div><div>Visit</div><div className="text-right">Defects</div><div>Status</div><div>Submitted</div><div />
          </div>
          <ul className="divide-y divide-emerald-100/70">
            {shown.map((r) => {
              const canReturn = r.status === "submitted" || r.status === "sent";
              return (
                <li key={r.estimateId} className="px-3 py-2.5 text-xs sm:text-[13px]">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 md:grid-cols-[minmax(0,2.2fr)_70px_minmax(0,1fr)_70px_60px_110px_120px_minmax(150px,auto)] md:items-center">
                    <Link href={href(r)} className="min-w-0">
                      <div className="truncate font-semibold text-emerald-950 hover:underline">
                        {r.title}
                        {r.estimateNumber && <span className="ml-1.5 font-normal text-emerald-700/60">#{r.estimateNumber}</span>}
                      </div>
                      <div className="truncate text-[11.5px] text-emerald-700/70">{[r.address, r.clientName].filter(Boolean).join(" · ") || "No address"}</div>
                    </Link>
                    <div className={`text-right md:order-none md:text-left ${STATUS_TEXT[r.status]} md:hidden`}>{REPORT_STATUS_LABEL[r.status]}</div>
                    <div className="col-span-2 flex flex-wrap gap-x-2 text-[11.5px] text-emerald-700/80 md:contents">
                      <span className="font-semibold tracking-wide text-emerald-800 md:text-[11px]">{ticketShort(r.ticketType) ?? "—"}</span>
                      <span className="truncate">{r.agents.join(", ") || "Unassigned"}</span>
                      <span className="tabular-nums">{shortDate(r.visitDate)}</span>
                      <span className="tabular-nums md:text-right">
                        {r.defectCount}<span className="md:hidden"> defect{r.defectCount === 1 ? "" : "s"}</span>
                      </span>
                    </div>
                    <div className={`hidden md:block ${STATUS_TEXT[r.status]}`}>{REPORT_STATUS_LABEL[r.status]}</div>
                    <div className="hidden tabular-nums text-emerald-700/80 md:block">{dateTime(r.submittedAt)}</div>
                    <div className="col-span-2 flex justify-end gap-1.5 md:col-span-1">
                      {r.status === "submitted" && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => act(`sent:${r.estimateId}`, () => api.markSent(r.estimateId))}
                          className="min-h-9 rounded-md border border-emerald-200 px-2.5 text-[11.5px] font-semibold text-emerald-800 hover:bg-emerald-50 md:min-h-7"
                        >
                          {busy === `sent:${r.estimateId}` ? "…" : "Mark sent"}
                        </button>
                      )}
                      {canReturn && (
                        <button
                          type="button"
                          onClick={() => { setReturning(returning === r.estimateId ? null : r.estimateId); setNote(""); }}
                          className="min-h-9 rounded-md border border-rose-200 px-2.5 text-[11.5px] font-semibold text-rose-700 hover:bg-rose-50 md:min-h-7"
                        >
                          Send back
                        </button>
                      )}
                    </div>
                  </div>
                  {r.status === "needs_changes" && r.returnNote && (
                    <div className="mt-1 text-[11.5px] text-rose-700/90">Office note: {r.returnNote}</div>
                  )}
                  {returning === r.estimateId && (
                    <form
                      className="mt-2 flex flex-col gap-1.5 sm:flex-row"
                      onSubmit={(e) => { e.preventDefault(); void act(`back:${r.estimateId}`, async () => { await api.sendBack(r.estimateId, note); notifyFieldReport(r.estimateId, "sent_back", note); }); }}
                    >
                      <input
                        autoFocus
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="What's missing? e.g. add after photos"
                        className="h-9 flex-1 rounded-md border border-emerald-200 px-2 text-[13px] outline-none focus:border-emerald-400"
                      />
                      <button type="submit" disabled={busy !== null || !note.trim()} className="h-9 rounded-md bg-rose-700 px-3 text-[12.5px] font-semibold text-white disabled:opacity-50">
                        {busy === `back:${r.estimateId}` ? "Sending…" : "Send back to agent"}
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
