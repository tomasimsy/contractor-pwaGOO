"use client";

/**
 * Field job page: one job, as the person on it sees it. Work first: a job
 * bar (back, title, address with Directions / Call links, status for the
 * day), then the Photos / Defects / Notes / Expenses tabs, then the job
 * sheet (shorthand editor with + Defect), then Submit report.
 *
 * Money: the dollar tally + Copy summary are hidden for now (SHOW_TALLY,
 * owner Dec 20 2026). Field agents still see their own expense amounts.
 * Crew see the sheet read-only, with money lines removed by the database,
 * and no dollar amounts anywhere. Everything goes through the field_job_*
 * RPCs, which check the person is on the job.
 */

import { DEFAULT_INSPECTION_DISCLAIMER, defectActionLabel, ticketShort } from "@/lib/fieldTicket";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import { PhotoViewer } from "@/components/field/PhotoViewer";
import { FieldClockBar } from "@/components/fieldJob/FieldClockBar";
import { AddExpenseSheet } from "@/components/fieldJob/AddExpenseSheet";
import { ShorthandEditor, type ShorthandEditorHandle } from "@/components/fieldJob/ShorthandEditor";
import { DefectDialog, RatesDialog } from "@/components/fieldJob/SheetDialogs";
import { DefectsPanel, TagBadge } from "@/components/fieldJob/DefectsPanel";
import { useFieldSheet, type SaveState } from "@/components/fieldJob/useFieldSheet";
import { useToast } from "@/components/field/Toast";
import { fieldReportsApi, reportStatus, type ReportDates } from "@/lib/fieldReports";
import { catalogItem } from "@/lib/fieldCatalog";
import { insertPair, parseSheet, summaryText, tally, money as sheetMoney } from "@/lib/fieldShorthand";
import {
  FIELD_STATUSES,
  fieldJobApi,
  fieldPhotoUrl,
  type FieldExpense,
  type FieldJob,
  type FieldNote,
  type FieldPhoto,
  type FieldDefect,
  type PhotoTag,
  type FieldStatus,
} from "@/lib/fieldJob";
import { dayOfLabel, toLocalDate, withLabel } from "@/lib/fieldDay";

const PANEL = "rounded-[12px] border border-[var(--doc-line)] bg-[var(--doc-surface)] p-4";
const EYEBROW = "text-[11.5px] font-bold uppercase tracking-[0.08em] text-[var(--doc-muted)]";
const BAR_BTN =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-[13px] font-semibold text-[var(--doc-ink)] hover:border-[var(--doc-accent)] hover:text-[var(--doc-accent-strong)] md:min-h-9";

type Tab = "notes" | "expenses" | "defects" | "photos";

const SAVE_LABEL: Record<SaveState, string> = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  local: "Saved on this phone",
  offline: "Offline, saved on this phone",
  conflict: "Changed by someone else",
  error: "Not saved to the office yet",
};

/** Copies text; falls back to a hidden textarea where the Clipboard API is missing (older iOS, http previews). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** Owner Dec 20 2026: hide the job tally (Materials / Labor / Travel / Total,
 * Rates & hours, Copy summary) from field agents for now. Flip to bring it back. */
const SHOW_TALLY = false;

function directionsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function when(iso: string): string {
  const d = new Date(iso);
  const today = toLocalDate(new Date());
  return toLocalDate(d) === today ? clock(iso) : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${clock(iso)}`;
}

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export default function FieldJobPage() {
  const params = useParams();
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const estimateId = params.id as string;
  const day = search.get("day") || toLocalDate(new Date());
  const { profile } = useAuth();
  const api = useMemo(() => fieldJobApi(supabase), []);
  const reports = useMemo(() => fieldReportsApi(supabase), []);
  const [report, setReport] = useState<ReportDates | null>(null);

  const [job, setJob] = useState<FieldJob | null>(null);
  const [ticket, setTicket] = useState<{ type: string | null; disclaimer: string | null } | null>(null);
  const [notes, setNotes] = useState<FieldNote[]>([]);
  const [photos, setPhotos] = useState<FieldPhoto[]>([]);
  const [defects, setDefects] = useState<FieldDefect[]>([]);
  const photoTag = useRef<PhotoTag>("before");
  const [expenses, setExpenses] = useState<FieldExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [viewer, setViewer] = useState<number | null>(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FieldExpense | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<ShorthandEditorHandle>(null);
  const [ratesOpen, setRatesOpen] = useState(false);
  const [defectOpen, setDefectOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { show: showToast, toast } = useToast();
  const tabParam = search.get("tab");
  // Stable, so the sheet's open/reset effect doesn't re-run each render.
  const closeExpense = useCallback(() => {
    setExpenseOpen(false);
    setEditingExpense(null);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const j = await api.job(estimateId, day);
      if (!j) {
        setMissing(true);
        return;
      }
      setJob(j);
      void api.tickets([estimateId]).then((m) => setTicket(m.get(estimateId) ?? null));
      void reports.mine(estimateId).then(setReport);
      const [n, p, x, d] = await Promise.all([
        api.notes(estimateId),
        api.photos(estimateId),
        j.canAddExpense ? api.expenses(estimateId) : Promise.resolve([]),
        api.defects(estimateId),
      ]);
      setNotes(n);
      setDefects(d);
      setPhotos(p);
      setExpenses(x);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load this job.");
    } finally {
      setLoading(false);
    }
  }, [api, reports, estimateId, day]);

  useEffect(() => {
    if (!profile) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [profile, load]);

  const sheet = useFieldSheet(api, estimateId, job?.crew.length ?? 1, !!job);
  const parsed = useMemo(() => parseSheet(sheet.body, catalogItem), [sheet.body]);
  const totals = useMemo(() => tally(parsed, sheet.rates), [parsed, sheet.rates]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  function setTab(t: Tab) {
    const q = new URLSearchParams(search.toString());
    if (t === "photos") q.delete("tab");
    else q.set("tab", t);
    const qs = q.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  }

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't save. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const backHref = `/today${day !== toLocalDate(new Date()) ? `?day=${day}` : ""}`;

  if (loading) return <div className="py-12 text-center text-sm text-[var(--doc-muted)]">Loading…</div>;
  if (missing || !job) {
    return (
      <div className="mx-auto max-w-xl py-10 text-center text-[var(--doc-ink)]">
        <div className="text-[15px] font-semibold">{error ?? "This job isn't on your list."}</div>
        <Link href={backHref} className="mt-3 inline-block text-[14px] font-semibold text-[var(--doc-accent-strong)]">‹ Back to Today</Link>
      </div>
    );
  }

  const dayLabel = dayOfLabel({ startDate: job.startDate ?? day, endDate: job.endDate }, day);
  const myName = profile?.fullName?.trim() || null;
  const others = job.crew.filter((n) => n !== myName);
  const showMoney = SHOW_TALLY && job.canAddExpense && sheet.canEdit;
  const tab: Tab = tabParam === "notes" ? "notes" : tabParam === "defects" ? "defects" : tabParam === "expenses" && job.canAddExpense ? "expenses" : "photos";
  const tabs: Array<{ key: Tab; label: string; count: number }> = [
    { key: "photos", label: "Photos", count: photos.length },
    { key: "defects", label: "Defects", count: defects.length },
    { key: "notes", label: "Notes", count: notes.length },
    ...(job.canAddExpense ? [{ key: "expenses" as Tab, label: "Expenses", count: expenses.length }] : []),
  ];
  // Only states that need attention; a normal save says nothing.
  const saveLabel = sheet.state === "saving" || sheet.state === "saved" ? "" : SAVE_LABEL[sheet.state];
  const crewLine = others.length ? withLabel(job.crew, [myName ?? ""]) : null;
  const clientFirst = job.clientName?.trim().split(/\s+/)[0] || null;
  const reportState = report && sheet.canEdit ? reportStatus(report, job.status) : null;
  const reportDone = reportState === "submitted" || reportState === "sent";

  async function copySummary() {
    const ok = await copyText(summaryText(parsed, sheet.rates, totals));
    if (ok) {
      setCopied(true);
      showToast("Summary copied");
    } else {
      showToast("Clipboard unavailable");
    }
  }

  return (
    <div className="text-[var(--doc-ink)]">
      {/* Job bar: full width under the app header, sticks while the sheet scrolls. */}
      <div className="z-20 -mx-4 md:sticky md:top-14 -mt-6 mb-3 border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Link href={backHref} aria-label="Back to Today" className="-ml-1 inline-flex min-h-10 min-w-9 shrink-0 items-center justify-center text-[18px] font-semibold text-[var(--doc-accent-strong)] sm:min-w-0 sm:text-[14px]">
              ‹<span className="ml-1 hidden sm:inline">Today</span>
            </Link>
            <div className="min-w-0 flex-1 border-l border-[var(--doc-line)] pl-3">
              <h1 className="truncate text-[16px] font-bold leading-tight tracking-[-0.01em]">
                {ticketShort(ticket?.type) && (
                  <span className="mr-2 align-[1px] text-[10.5px] font-bold tracking-[0.08em] text-[var(--doc-label)]">{ticketShort(ticket?.type)}</span>
                )}
                {job.title}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-[13px] text-[var(--doc-muted)]">
                {job.address && <span className="min-w-0 truncate">{job.address}</span>}
                <span className="flex shrink-0 items-baseline gap-3 font-semibold text-[var(--doc-accent-strong)]">
                  {job.address && (
                    <a href={directionsUrl(job.address)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center">
                      Directions
                    </a>
                  )}
                  {job.clientPhone && (
                    <a href={`tel:${job.clientPhone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-8 items-center">
                      Call {clientFirst ?? "client"}
                    </a>
                  )}
                </span>
                {(crewLine || dayLabel) && <span className="shrink-0">{[dayLabel, crewLine].filter(Boolean).join(" · ")}</span>}
              </div>
            </div>
          </div>
          {showMoney && (
            <button
              type="button"
              onClick={() => setRatesOpen(true)}
              aria-expanded={ratesOpen}
              className={`${BAR_BTN} hidden md:inline-flex ${ratesOpen ? "border-[var(--doc-accent)] text-[var(--doc-accent-strong)]" : ""}`}
            >
              Rates &amp; hours
            </button>
          )}
          <div
            className="grid w-full grid-cols-3 gap-0.5 rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-tint)] p-[3px] md:w-auto"
            role="radiogroup"
            aria-label="Job status today"
          >
            {FIELD_STATUSES.map((s) => {
              const on = job.status === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={busy !== null}
                  onClick={() => !on && run(`status:${s.key}`, () => api.setStatus(estimateId, day, s.key as FieldStatus))}
                  className={`min-h-11 whitespace-nowrap rounded-[8px] px-3 text-[13.5px] transition-colors md:min-h-9 ${
                    on ? "bg-[var(--doc-accent)] font-bold text-white shadow-sm" : "font-medium text-[var(--doc-label)] hover:text-[var(--doc-ink)]"
                  }`}
                >
                  {busy === `status:${s.key}` ? "…" : s.label}
                  {on && job.statusAt && busy !== `status:${s.key}` && <span className="ml-1 hidden font-semibold opacity-80 sm:inline">{clock(job.statusAt)}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {reportState === "needs_changes" && (
        <div role="alert" className="mx-auto mb-3 max-w-[1180px] rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-[13.5px]">
          <span className="font-bold text-danger">Office sent this back.</span> {report?.returnNote ?? "Check the report and submit again."}
        </div>
      )}

      {error && <div role="alert" className="mx-auto mb-3 max-w-[1180px] rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      <div className="mx-auto grid max-w-[1180px] grid-cols-1 items-start gap-3 min-[880px]:grid-cols-[minmax(0,1.6fr)_minmax(310px,0.92fr)] min-[880px]:gap-[18px]">
        {/* Stage: the job sheet. */}
        <section className={`${PANEL} flex flex-col gap-2.5`} aria-labelledby="sheet-title">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--doc-line)] pb-2.5">
            <h2 id="sheet-title" className={EYEBROW}>
              {sheet.canEdit ? "Scope" : "Scope · from the field agent"}
            </h2>
            {sheet.canEdit && (
              <button
                type="button"
                onClick={() => setDefectOpen(true)}
                className="min-h-10 shrink-0 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-field)] px-3 text-[13px] font-semibold hover:border-[var(--doc-accent)] hover:text-[var(--doc-accent-strong)] sm:min-h-9"
              >
                + Defect
              </button>
            )}
          </div>

          {sheet.conflict && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-3 py-2 text-[13px] text-[var(--doc-notice-text)]">
              <span>{sheet.conflictBy ?? "Someone"} changed this sheet. You&apos;re seeing their version.</span>
              <span className="flex gap-3 font-semibold">
                <button type="button" onClick={sheet.keepTheirs} className="min-h-9">Use theirs</button>
                <button type="button" onClick={sheet.keepMine} className="min-h-9 underline underline-offset-2">Keep my version</button>
              </span>
            </div>
          )}

          {!sheet.ready ? (
            <div className="py-10 text-center text-[13px] text-[var(--doc-muted)]">Loading sheet…</div>
          ) : !sheet.canEdit && !sheet.body.trim() ? (
            <p className="py-6 text-[13.5px] text-[var(--doc-muted)]">The field agent hasn&apos;t written up this job yet.</p>
          ) : (
            <ShorthandEditor
              ref={editorRef}
              value={sheet.body}
              onChange={sheet.setBody}
              tags={parsed.tags}
              readOnly={!sheet.canEdit}
              placeholder={"Replaced pipe boot on north slope\nm 145\n2 i @ 75\n2 15882"}
            />
          )}

          {sheet.canEdit && parsed.unknownSkus.length > 0 && (
            <p className="text-[12.5px] text-[var(--doc-danger)]">
              Not in the catalog: {parsed.unknownSkus.join(", ")}. Check the SKU, or write it as “1 i = price”.
            </p>
          )}

          {sheet.canEdit && saveLabel && (
            <div className={`text-right text-[12.5px] ${sheet.state === "error" ? "text-[var(--doc-danger)]" : "text-[var(--doc-muted)]"}`}>
              {saveLabel}
              {sheet.state === "error" && (
                <button type="button" onClick={sheet.retry} className="ml-2 font-semibold text-[var(--doc-accent-strong)]">Retry</button>
              )}
            </div>
          )}
        </section>

        {/* Inspector: the job's photos / defects / notes / expenses (first on a phone), then the tally when shown. */}
        <div className="order-first flex flex-col gap-3 min-[880px]:order-none min-[880px]:sticky min-[880px]:top-[136px]">
          {showMoney && (
            <section className={PANEL} aria-labelledby="tally-title">
              <div className="mb-1 flex items-center justify-between">
                <h2 id="tally-title" className={EYEBROW}>Job tally</h2>
                <button type="button" onClick={() => setRatesOpen(true)} className="min-h-9 text-[12.5px] font-semibold text-[var(--doc-accent-strong)]">
                  Rates · {sheet.rates.techs} {sheet.rates.techs === 1 ? "tech" : "techs"}
                </button>
              </div>
              <dl className="text-[14px]">
                {[
                  ["Materials", totals.materials, null],
                  ["Labor", totals.labor, `${sheet.rates.laborHours} hrs × $${sheet.rates.laborRate}`],
                  ["Travel", totals.travel, `${sheet.rates.travelHours} hrs × $${sheet.rates.travelRate}`],
                ].map(([label, value, hint]) => (
                  <div key={label as string} className="flex items-baseline justify-between border-b border-[var(--doc-line)] py-2">
                    <dt className="text-[var(--doc-label)]">
                      {label}
                      {hint && <span className="ml-1.5 text-[12px] text-[var(--doc-hint)]">{hint}</span>}
                    </dt>
                    <dd className="font-semibold tabular-nums">{sheetMoney(value as number)}</dd>
                  </div>
                ))}
                <div className="flex items-baseline justify-between pt-2.5">
                  <dt className="text-[15px] font-bold">Total</dt>
                  <dd className="text-[19px] font-bold tabular-nums tracking-[-0.015em]">{sheetMoney(totals.total)}</dd>
                </div>
              </dl>
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  onClick={() => void copySummary()}
                  className={`min-h-11 rounded-lg px-4 text-[14px] font-semibold text-white transition-colors ${copied ? "bg-[var(--doc-ink)]" : "bg-[var(--doc-accent)] hover:bg-[var(--doc-accent-hover)]"}`}
                >
                  {copied ? "Copied" : "Copy summary"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null || (!parsed.notes.length && totals.total === 0)}
                  onClick={() =>
                    void run("summary-note", async () => {
                      await api.addNote(estimateId, summaryText(parsed, sheet.rates, totals));
                      showToast("Posted to job notes");
                    })
                  }
                  className="min-h-11 rounded-lg border border-[var(--doc-line)] px-3 text-[13px] font-semibold text-[var(--doc-label)] hover:border-[var(--doc-accent)] disabled:opacity-40"
                >
                  {busy === "summary-note" ? "Posting…" : "Post to notes"}
                </button>
              </div>
            </section>
          )}

          <section className={PANEL} aria-label="Job notes, expenses and photos">
            <div role="tablist" className={`mb-3 grid gap-0.5 rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-tint)] p-[3px] ${tabs.length === 4 ? "grid-cols-4" : "grid-cols-3"}`}>
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={`min-h-10 rounded-[8px] px-1 text-[13px] md:min-h-9 ${tab === t.key ? "bg-[var(--doc-surface)] font-bold text-[var(--doc-ink)] shadow-sm" : "font-medium text-[var(--doc-muted)]"}`}
                >
                  {t.label}
                  {t.count > 0 && <span className="ml-1 tabular-nums text-[var(--doc-hint)]">{t.count}</span>}
                </button>
              ))}
            </div>

            {tab === "notes" && (
              <div role="tabpanel">
                <form
                  className="mb-1 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const body = note.trim();
                    if (!body) return;
                    void run("note", async () => {
                      await api.addNote(estimateId, body);
                      setNote("");
                    });
                  }}
                >
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Add a note…"
                    aria-label="New note"
                    className="min-h-11 min-w-0 flex-1 rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-page)] px-3 text-[14px] focus:border-[var(--doc-accent-strong)] focus:outline-none"
                  />
                  <button type="submit" disabled={!note.trim() || busy !== null} className="min-h-11 rounded-[10px] bg-[var(--doc-ink)] px-4 text-[14px] font-semibold text-[var(--doc-page)] disabled:opacity-40">
                    {busy === "note" ? "…" : "Post"}
                  </button>
                </form>
                {job.details && (
                  <p className="my-2 whitespace-pre-line rounded-lg bg-[var(--doc-tint)] px-3 py-2 text-[14px] leading-[1.4]">{job.details}</p>
                )}
                {notes.map((n) => (
                  <div key={n.id} className="border-t border-[var(--doc-line)] py-2 first:border-t-0">
                    <div className="text-[12.5px] text-[var(--doc-muted)]">
                      <b className="font-semibold text-[var(--doc-ink)]">{n.mine ? "You" : n.author}</b> · {when(n.createdAt)}
                    </div>
                    <p className="mt-0.5 whitespace-pre-line text-[14px] leading-[1.4]">{n.body}</p>
                  </div>
                ))}
              </div>
            )}

            {tab === "expenses" && job.canAddExpense && (
              <div role="tabpanel">
                <div className="mb-1 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingExpense(null);
                      setExpenseOpen(true);
                    }}
                    className="min-h-10 text-[13.5px] font-semibold text-[var(--doc-accent-strong)]"
                  >
                    + Add expense
                  </button>
                </div>
                {expenses.map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      onClick={() => {
                        setEditingExpense(x);
                        setExpenseOpen(true);
                      }}
                      aria-label={`Edit expense: ${x.description || x.category || "Expense"}, ${money(x.amount)}`}
                      className="flex min-h-11 w-full items-baseline justify-between gap-3 border-t border-[var(--doc-line)] py-2 text-left"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[14px]">{x.description || x.category || "Expense"}</div>
                        <div className="text-[12px] text-[var(--doc-muted)]">
                          {x.paidBy === "company" ? "Company paid" : "Pay me back"}
                          {x.receiptUrl ? " · receipt" : ""}
                        </div>
                      </div>
                      <span className="flex shrink-0 items-baseline gap-2.5">
                        <b className="text-[14px] font-semibold tabular-nums">{money(x.amount)}</b>
                        <span className="text-[13px] font-medium text-[var(--doc-accent-strong)]">Edit</span>
                      </span>
                    </button>
                ))}
              </div>
            )}

            {tab === "defects" && (
              <DefectsPanel
                actionLabel={defectActionLabel(ticket?.type)}
                defects={defects}
                photos={photos}
                canEdit={job.canAddExpense}
                busy={busy !== null}
                srcFor={(p) => fieldPhotoUrl(estimateId, p.storagePath)}
                onOpenPhoto={(p) => setViewer(photos.findIndex((x) => x.id === p.id))}
                onSave={(d) => run("defect", async () => void (await api.saveDefect(estimateId, d)))}
                onDelete={(id) => run("defect", () => api.deleteDefect(estimateId, id))}
                onAddPhotos={(defectId, tag, files) =>
                  run("photo", async () => {
                    for (const file of files) await api.addPhoto(estimateId, file, tag, defectId);
                  })
                }
              />
            )}

            {tab === "photos" && (
              <div role="tabpanel">
                <div className="grid grid-cols-4 gap-1.5">
                  {photos.slice(0, 10).map((p, i) => (
                    <button key={p.id} type="button" onClick={() => setViewer(i)} className="relative aspect-square overflow-hidden rounded-lg bg-[var(--doc-tint)]" aria-label={`Open ${p.photoType} photo ${i + 1}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={fieldPhotoUrl(estimateId, p.storagePath)} alt="" className="size-full object-cover" loading="lazy" />
                      <TagBadge tag={p.photoType} />
                    </button>
                  ))}
                  {(["before", "after"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        photoTag.current = t;
                        fileRef.current?.click();
                      }}
                      disabled={busy !== null}
                      className="flex aspect-square flex-col items-center justify-center rounded-lg border border-dashed border-[var(--doc-line)] text-[12px] font-semibold leading-tight text-[var(--doc-accent-strong)]"
                    >
                      {busy === "photo" ? "Saving…" : <>+ {t === "before" ? "Before" : "After"}<br />photo</>}
                    </button>
                  ))}
                </div>
                {photos.length > 10 && (
                  <button type="button" onClick={() => setViewer(0)} className="mt-2 min-h-9 text-[13px] font-semibold text-[var(--doc-accent-strong)]">
                    See all {photos.length}
                  </button>
                )}
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                // No capture attribute: the phone offers camera, photo library or files.
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) {
                  void run("photo", async () => {
                    for (const file of files) await api.addPhoto(estimateId, file, photoTag.current);
                  });
                }
              }}
            />
          </section>
        </div>
      </div>

      {showMoney && (
        <RatesDialog
          open={ratesOpen}
          rates={sheet.rates}
          onClose={() => setRatesOpen(false)}
          onSave={(r) => {
            sheet.setRates(r);
            setRatesOpen(false);
          }}
        />
      )}
      {sheet.canEdit && (
        <DefectDialog
          open={defectOpen}
          onClose={() => setDefectOpen(false)}
          onPick={(pair) => {
            const at = editorRef.current?.cursor() ?? sheet.body.length;
            const next = insertPair(sheet.body, at, pair);
            sheet.setBody(next.text);
            setDefectOpen(false);
            window.setTimeout(() => editorRef.current?.setCursor(next.cursor), 0);
          }}
        />
      )}
      {toast}

      {reportState && (
        <div
          className={`z-30 mx-auto mt-3 flex max-w-[1180px] items-center justify-end gap-3 ${
            job.status === "done" && !reportDone
              ? "sticky bottom-[73px] -mx-1 rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-2 shadow-sm lg:bottom-4"
              : ""
          }`}
        >
          {reportDone && (
            <span className="min-w-0 flex-1 text-[13px] text-[var(--doc-muted)]">
              {reportState === "sent" ? "Sent to the customer" : `Submitted ${when(report!.submittedAt!)}`}
            </span>
          )}
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => run("submit", async () => { await reports.submit(estimateId); showToast("Report submitted"); })}
            className="min-h-11 w-full shrink-0 rounded-lg bg-[var(--doc-accent)] px-5 text-[14px] font-bold text-white disabled:opacity-60 sm:w-auto"
          >
            {busy === "submit" ? "…" : reportDone ? "Submit again" : "Submit report"}
          </button>
        </div>
      )}

      {ticket?.type === "inspection" && (
        <details className="mx-auto mt-3 max-w-[1180px] text-[12px] leading-[1.45] text-[var(--doc-muted)]">
          <summary className="min-h-9 cursor-pointer py-2 font-semibold text-[var(--doc-label)]">Fine print</summary>
          <p className="whitespace-pre-line">{ticket.disclaimer || DEFAULT_INSPECTION_DISCLAIMER}</p>
        </details>
      )}

      <div className="mx-auto max-w-[1180px]">
        <FieldClockBar estimateId={estimateId} />
      </div>

      <PhotoViewer photos={photos} start={viewer} onClose={() => setViewer(null)} srcFor={(p) => fieldPhotoUrl(estimateId, p.storagePath)} />
      <AddExpenseSheet
        open={expenseOpen}
        jobName={job.projectName ?? job.title}
        expense={editingExpense}
        onClose={closeExpense}
        onDelete={
          editingExpense
            ? async () => {
                await api.deleteExpense(editingExpense.id);
                closeExpense();
                await load();
              }
            : undefined
        }
        onSave={async (input) => {
          if (editingExpense) {
            await api.updateExpense({ estimateId, expenseId: editingExpense.id, ...input });
          } else {
            await api.addExpense({
              estimateId,
              ...input,
              category: input.category ?? "other",
              paidBy: input.paidBy ?? "company",
            });
          }
          setExpenseOpen(false);
          setEditingExpense(null);
          await load();
        }}
      />
    </div>
  );
}
