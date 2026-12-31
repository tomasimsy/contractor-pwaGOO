"use client";

/**
 * Field job page: one job, as the person on it sees it. Work first: a job
 * bar (back, title, address with Directions / Call links, status for the
 * day), then the Photos / Defects / Notes / Expenses tabs, then the job
 * sheet (shorthand editor), then Submit report. Defects are added in the Defects tab.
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
import { FieldClockBar, useFieldClock } from "@/components/fieldJob/FieldClockBar";
import { AddExpenseSheet } from "@/components/fieldJob/AddExpenseSheet";
import { ShorthandEditor, type ShorthandEditorHandle } from "@/components/fieldJob/ShorthandEditor";
import { RatesDialog } from "@/components/fieldJob/SheetDialogs";
import { ScopeAddLine } from "@/components/fieldJob/ScopeAddLine";
import { Modal } from "@/components/ui/Modal";
import { ReportPreview } from "@/components/fieldJob/ReportPreview";
import { roofTypeOf } from "@/lib/fieldReports/jobContext";
import { DefectRows, DefectScreen, TagBadge, notFixed, type DefectDraft } from "@/components/fieldJob/DefectsPanel";
import { useFieldSheet, type SaveState } from "@/components/fieldJob/useFieldSheet";
import { useToast } from "@/components/field/Toast";
import { plainError } from "@/lib/plainError";
import { fieldReportsApi, reportStatus, type ReportDates } from "@/lib/fieldReports";
import { catalogItem } from "@/lib/fieldCatalog";
import { addSheetLine, hoursLine, parseSheet, sheetRates, summaryText, tally, money as sheetMoney } from "@/lib/fieldShorthand";
import {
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

const EYEBROW = "text-[12px] font-bold uppercase tracking-[0.07em] text-[var(--doc-muted)]";
const PRIMARY =
  "inline-flex min-h-12 items-center justify-center rounded-[10px] bg-[var(--doc-accent)] px-5 text-[16px] font-bold text-white hover:bg-[var(--doc-accent-hover)] disabled:opacity-60";
/** An unposted note stays on this phone, so a lost signal or leaving the page doesn't lose it. */
const noteKey = (estimateId: string) => `field-note:${estimateId}`;
function readNote(estimateId: string): string {
  try {
    return localStorage.getItem(noteKey(estimateId)) ?? "";
  } catch {
    return "";
  }
}

/** Beside a heading: who reads what is typed there. */
const HINT = "text-[12.5px] font-normal normal-case tracking-normal text-[var(--doc-muted)]";
const ROW = "flex min-h-[52px] w-full items-center gap-3 border-b border-[var(--doc-line)] py-2 text-left";

type Section = "photos" | "notes" | "expenses";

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
  // Signed storage links for all photos, fetched in one call; null until the first answer.
  const [links, setLinks] = useState<Record<string, string> | null>(null);
  const [defects, setDefects] = useState<FieldDefect[]>([]);
  const photoTag = useRef<PhotoTag>("before");
  const [expenses, setExpenses] = useState<FieldExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNoteText] = useState(() => (typeof window === "undefined" ? "" : readNote(estimateId)));
  const [noteError, setNoteError] = useState<string | null>(null);
  const setNote = (text: string) => {
    setNoteText(text);
    try {
      if (text) localStorage.setItem(noteKey(estimateId), text);
      else localStorage.removeItem(noteKey(estimateId));
    } catch {
      // Private mode or full storage: typing still works, it just isn't kept.
    }
  };
  const [viewer, setViewer] = useState<number | null>(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FieldExpense | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<ShorthandEditorHandle>(null);
  const [ratesOpen, setRatesOpen] = useState(false);
  const clockState = useFieldClock(estimateId);
  const [askClockOut, setAskClockOut] = useState(false);
  /** A materials expense just saved, offered once as a charge in Scope. */
  const [chargeOffer, setChargeOffer] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const { show: showToast, toast } = useToast();
  const openParam = search.get("open");
  const defectParam = search.get("defect");
  const viewParam = search.get("view");
  // Stable, so the sheet's open/reset effect doesn't re-run each render.
  const closeExpense = useCallback(() => {
    setExpenseOpen(false);
    setEditingExpense(null);
  }, []);

  const linkPhotos = useCallback(async () => {
    try {
      const res = await fetch(`/api/field-jobs/photo-urls?estimateId=${encodeURIComponent(estimateId)}`);
      const body = (await res.json()) as { urls?: Record<string, string> };
      setLinks(body.urls ?? {});
    } catch {
      setLinks({});
    }
  }, [estimateId]);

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
      if (p.length) void linkPhotos();
      setExpenses(x);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load this job.");
    } finally {
      setLoading(false);
    }
  }, [api, reports, estimateId, day, linkPhotos]);

  useEffect(() => {
    if (!profile) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [profile, load]);

  const sheet = useFieldSheet(api, estimateId, job?.crew.length ?? 1, !!job);
  const parsed = useMemo(() => parseSheet(sheet.body, catalogItem), [sheet.body]);
  // Labor / travel lines typed in Scope override Rates & hours.
  const rates = useMemo(() => sheetRates(parsed, sheet.rates), [parsed, sheet.rates]);
  const totals = useMemo(() => tally(parsed, rates), [parsed, rates]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  /** Sub-views live in the URL so the phone's back button closes them. */
  function setParam(key: "open" | "defect" | "view", value: string | null, push = false) {
    const q = new URLSearchParams(window.location.search);
    if (value) q.set(key, value);
    else q.delete(key);
    const qs = q.toString();
    const url = `${pathname}${qs ? `?${qs}` : ""}`;
    // Native history: router.push/replace refetched the whole dynamic page from the server on every tap (the lag).
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }

  async function saveDefect(d: DefectDraft): Promise<string | null> {
    setBusy("defect");
    setError(null);
    try {
      const id = await api.saveDefect(estimateId, d);
      await refresh(["defects"]);
      return id;
    } catch (err) {
      setError(!navigator.onLine ? "No signal. Your text is kept on this phone. Tap Save when you're back online." : err instanceof Error ? err.message : "That didn't save. Try again.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  /** Re-reads only the lists a save changed, so a note or photo doesn't wait on the whole job reloading. */
  async function refresh(what: Array<"notes" | "photos" | "defects" | "expenses">) {
    await Promise.all(
      what.map(async (w) => {
        if (w === "notes") setNotes(await api.notes(estimateId));
        else if (w === "photos") {
          setPhotos(await api.photos(estimateId));
          await linkPhotos();
        }
        else if (w === "defects") setDefects(await api.defects(estimateId));
        else setExpenses(await api.expenses(estimateId));
      }),
    );
  }

  async function run(key: string, fn: () => Promise<void>, only?: Parameters<typeof refresh>[0]) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await (only ? refresh(only) : load());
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
  // Rates & hours stay editable for the field agent even while the tally is hidden (owner, Dec 21).
  const canEditRates = job.canAddExpense && sheet.canEdit;
  const canEdit = job.canAddExpense;
  // Crew never see costs: the report summary (scope + dollars) is for the agent and the office.
  const shownNotes = canEdit ? notes : notes.filter((n) => !/^Total: \$/m.test(n.body));
  const crewLine = others.length ? withLabel(job.crew, [myName ?? ""]) : null;
  const clientFirst = job.clientName?.trim().split(/\s+/)[0] || null;
  const reportState = report && sheet.canEdit ? reportStatus(report, job.status) : null;
  const reportDone = reportState === "submitted" || reportState === "sent";
  // Only states that need attention; a normal save says nothing.
  const saveLabel = sheet.state === "saving" || sheet.state === "saved" ? "" : SAVE_LABEL[sheet.state];
  const actionLabel = defectActionLabel(ticket?.type);
  const phase: "before" | "working" | "done" = job.status === "done" ? "done" : job.status === "started" ? "working" : "before";
  const jobPhotos = photos.filter((p) => !p.defectId);
  // Straight from storage; the per-photo API route is only the fallback when no link came back.
  const srcFor = (p: Pick<FieldPhoto, "storagePath">) => (links ? (links[p.storagePath] ?? fieldPhotoUrl(estimateId, p.storagePath)) : undefined);
  const openPhoto = (p: FieldPhoto) => setViewer(photos.findIndex((x) => x.id === p.id));
  const section: Section | null =
    openParam === "photos" || openParam === "notes" || (openParam === "expenses" && canEdit) ? openParam : null;
  const telHref = job.clientPhone ? `tel:${job.clientPhone.replace(/[^\d+]/g, "")}` : null;
  const statusAt = job.statusAt ? clock(job.statusAt) : null;
  const statusLine =
    phase === "working" ? `Started ${statusAt ?? ""}`.trim() : phase === "done" ? `Done ${statusAt ?? ""}`.trim() : job.status === "on_the_way" ? "On the way" : dayLabel;

  // Report gaps, shown once the job is Done. Service jobs only: inspections recommend, they don't fix.
  const gaps: Array<{ label: string; defectId: string }> = [];
  if (phase === "done" && sheet.canEdit && actionLabel === "Corrected") {
    const open = defects.filter((d) => notFixed(d, actionLabel));
    if (open.length) gaps.push({ label: `${open.length} defect${open.length === 1 ? "" : "s"} not fixed`, defectId: open[0].id });
    const noAfter = defects.filter((d) => !photos.some((p) => p.defectId === d.id && p.photoType === "after"));
    if (noAfter.length) gaps.push({ label: `${noAfter.length} defect${noAfter.length === 1 ? " has" : "s have"} no after photo`, defectId: noAfter[0].id });
  }

  async function copySummary() {
    const ok = await copyText(summaryText(parsed, rates, totals));
    if (ok) {
      setCopied(true);
      showToast("Summary copied");
    } else {
      showToast("Clipboard unavailable");
    }
  }

  const addToScope = (line: string) => sheet.setBody(addSheetLine(sheet.body, line));
  const setStatus = (s: FieldStatus) => run(`status:${s}`, () => api.setStatus(estimateId, day, s));
  /** Materials / labor / travel / total, as the old job tally showed them. Field agent only. */
  const costLines = (
    <dl className="text-[14px]">
      {[
        ["Materials", totals.materials, null],
        ["Labor", totals.labor, hoursLine(rates.techs, rates.laborHours, rates.laborRate)],
        ["Travel", totals.travel, hoursLine(rates.techs, rates.travelHours, rates.travelRate)],
      ].map(([label, value, hint]) => (
        <div key={label as string} className="flex items-baseline justify-between border-b border-[var(--doc-line)] py-2">
          <dt className="text-[var(--doc-label)]">
            {label}
            {hint && <span className="ml-1.5 text-[12px] text-[var(--doc-muted)]">{hint}</span>}
          </dt>
          <dd className="font-semibold tabular-nums">{sheetMoney(value as number)}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between pt-2.5">
        <dt className="text-[15px] font-bold">Total</dt>
        <dd className="text-[19px] font-bold tabular-nums tracking-[-0.015em]">{sheetMoney(totals.total)}</dd>
      </div>
    </dl>
  );

  /** Inside the Scope box, under what the agent types: what the office will get, updating as they type. */
  const officeLines = (
    <div className="font-sans text-[12.5px] leading-[1.5] text-[var(--doc-muted)]">
      <div className="text-[11px] font-bold uppercase tracking-[0.07em]">Sent to the office</div>
      {parsed.notes.length > 0 && <p className="mt-1 whitespace-pre-line text-[var(--doc-label)]">{parsed.notes.join("\n")}</p>}
      <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 tabular-nums">
        <dt>Materials</dt>
        <dd className="text-right">{sheetMoney(totals.materials)}</dd>
        <dt>Labor: {hoursLine(rates.techs, rates.laborHours, rates.laborRate)}</dt>
        <dd className="text-right">{sheetMoney(totals.labor)}</dd>
        <dt>Travel: {hoursLine(rates.techs, rates.travelHours, rates.travelRate)}</dt>
        <dd className="text-right">{sheetMoney(totals.travel)}</dd>
        <dt className="font-semibold text-[var(--doc-ink)]">Total</dt>
        <dd className="text-right font-semibold text-[var(--doc-ink)]">{sheetMoney(totals.total)}</dd>
      </dl>
    </div>
  );

  // What the office gets besides the customer report: scope + costs, posted as a job note (agent only, never crew).
  const officeSummary = canEditRates && (parsed.notes.length > 0 || totals.total > 0) ? summaryText(parsed, rates, totals) : null;
  const submit = () =>
    run("submit", async () => {
      // The estimate is filled from the saved Scope, so typing not sent yet goes first.
      if (!(await sheet.flush())) throw new Error("Your Scope isn't saved yet. Check it, then tap Submit again.");
      await reports.submit(estimateId, officeSummary && `Report summary\n\n${officeSummary}`);
      showToast("Report submitted");
    });
  const statusBusy = busy?.startsWith("status:") ?? false;

  /** The one next step for this job, plus the clock. Bottom bar on a phone, right of the title on desktop. */
  const actions = (
    <>
      <FieldClockBar clock={clockState} />
      {phase === "before" && job.status !== "on_the_way" && (
        <button type="button" disabled={busy !== null} onClick={() => setStatus("on_the_way")} className="min-h-12 shrink-0 px-1 text-[14px] font-bold text-[var(--doc-accent-strong)] disabled:opacity-60">
          {busy === "status:on_the_way" ? "…" : "On the way"}
        </button>
      )}
      {phase === "before" && (
        <button type="button" disabled={busy !== null} onClick={() => setStatus("started")} className={`${PRIMARY} flex-1 lg:flex-none lg:min-w-40`}>
          {statusBusy ? "…" : "Start job"}
        </button>
      )}
      {phase === "working" && (
        <button type="button" disabled={busy !== null} onClick={() => (clockState.shift && !clockState.elsewhere ? setAskClockOut(true) : void setStatus("done"))} className={`${PRIMARY} flex-1 lg:flex-none lg:min-w-40`}>
          {statusBusy ? "…" : "Mark done"}
        </button>
      )}
      {phase === "done" && reportState && !reportDone && (
        <button type="button" disabled={busy !== null} onClick={submit} className={`${PRIMARY} flex-1 lg:flex-none lg:min-w-40`}>
          {busy === "submit" ? "…" : "Submit report"}
        </button>
      )}
      {phase === "done" && reportDone && (
        <>
          <span className="min-w-0 flex-1 text-right text-[13px] text-[var(--doc-muted)] lg:flex-none">
            {reportState === "sent" ? "Sent to the customer" : `Submitted ${when(report!.submittedAt!)}`}
          </span>
          <button type="button" disabled={busy !== null} onClick={submit} className="min-h-12 shrink-0 rounded-[10px] border border-[var(--doc-line)] px-4 text-[14px] font-bold text-[var(--doc-ink)] disabled:opacity-60">
            {busy === "submit" ? "…" : "Submit again"}
          </button>
        </>
      )}
      {phase === "done" && !reportState && (
        <span className="flex-1 text-right text-[14px] font-semibold text-[var(--doc-muted)] lg:flex-none">Done {statusAt}</span>
      )}
    </>
  );

  // Report preview: the customer report as the office will see it, read-only, with Submit at the bottom.
  if (viewParam === "report" && !defectParam && reportState) {
    const canSubmit = !reportDone;
    const submitBtn = canSubmit && (
      <button type="button" disabled={busy !== null} onClick={() => void submit().then(() => router.back())} className={`${PRIMARY} flex-1 lg:flex-none lg:min-w-40`}>
        {busy === "submit" ? "…" : "Submit report"}
      </button>
    );
    return (
      <div className="text-[var(--doc-ink)]">
        <div className="-mx-4 -mt-6 mb-4 border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <div className="mx-auto flex max-w-[760px] items-center gap-2">
            <button type="button" onClick={() => router.back()} aria-label="Back to the job" className="-ml-3 -mr-2 inline-flex min-h-11 min-w-11 items-center justify-center text-[20px] font-semibold text-[var(--doc-accent-strong)]">
              ‹
            </button>
            <h1 className="flex-1 truncate text-[17px] font-bold">Report preview</h1>
            <div className="hidden lg:flex">{submitBtn}</div>
          </div>
        </div>
        {error && <div role="alert" className="mx-auto mb-3 max-w-[760px] rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}
        <div className="mx-auto max-w-[760px]">
          <ReportPreview
            ticketType={ticket?.type}
            disclaimer={ticket?.disclaimer}
            client={job.clientName ?? null}
            address={job.address ?? null}
            visitDate={job.startDate ?? day}
            defects={defects}
            photos={photos}
            actionLabel={actionLabel}
            srcFor={srcFor}
            onOpenPhoto={openPhoto}
          />
          {officeSummary && (
            <section aria-labelledby="office-title" className="mt-6 border-t-2 border-[var(--doc-ink)] pt-3">
              <h2 id="office-title" className="text-[15.5px] font-bold">Sent to the office</h2>
              <p className="text-[12.5px] text-[var(--doc-muted)]">Posted to job notes when you submit. Not in the customer report.</p>
              {parsed.notes.length > 0 && (
                <>
                  <h3 className={`${EYEBROW} mt-4`}>Job description</h3>
                  <p className="mt-1 whitespace-pre-line text-[14.5px] leading-[1.45]">{parsed.notes.join("\n")}</p>
                </>
              )}
              <h3 className={`${EYEBROW} mt-4`}>Cost</h3>
              {costLines}
              <button type="button" onClick={() => setRatesOpen(true)} className="mt-1 min-h-11 text-[13px] font-semibold text-[var(--doc-accent-strong)]">
                Edit rates &amp; hours
              </button>
            </section>
          )}
        </div>
        {submitBtn && (
          <>
            <div aria-hidden className="h-20 lg:hidden" />
            <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-[var(--doc-line)] bg-[var(--doc-surface)] px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6 lg:hidden">
              {submitBtn}
            </div>
          </>
        )}
        {canEditRates && <RatesDialog open={ratesOpen} rates={sheet.rates} fromScope={parsed} onClose={() => setRatesOpen(false)} onSave={(r) => { sheet.setRates(r); setRatesOpen(false); }} />}
        <PhotoViewer photos={photos} start={viewer} onClose={() => setViewer(null)} srcFor={srcFor} />
        {toast}
      </div>
    );
  }

  // A defect opened from the list (or "new"): its own screen, everything for that defect.
  const defectOpen = defectParam ? (defectParam === "new" ? null : defects.find((d) => d.id === defectParam) ?? undefined) : undefined;
  if (defectParam && (defectParam === "new" ? canEdit : defectOpen)) {
    // What this page already knows about the roof. The office's title and details are only read here for the roof type, never sent to the AI.
    const others = defects.filter((d) => d.id !== defectParam).map((d) => [d.title, d.found].filter(Boolean).join(": "));
    const jobRoof = roofTypeOf([others.join("\n"), parsed.notes.join("\n"), job.title, job.details]);
    return (
      <div className="text-[var(--doc-ink)]">
        <div className="-mx-4 -mt-6 mb-4 border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <div className="mx-auto flex max-w-[760px] items-center gap-2">
            <button type="button" onClick={() => router.back()} aria-label="Back to the job" className="-ml-3 -mr-2 inline-flex min-h-11 min-w-11 items-center justify-center text-[20px] font-semibold text-[var(--doc-accent-strong)]">
              ‹
            </button>
            <h1 className="truncate text-[17px] font-bold">{defectOpen ? defectOpen.title : "New defect"}</h1>
          </div>
        </div>
        <div className="mx-auto max-w-[760px]">
          <DefectScreen
            key={defectParam}
            defect={defectOpen ?? null}
            photos={photos}
            canEdit={canEdit}
            busy={busy !== null}
            error={error}
            unsavedKey={`field-defect:${estimateId}:${defectParam}`}
            actionLabel={actionLabel}
            srcFor={srcFor}
            onOpenPhoto={openPhoto}
            onSave={saveDefect}
            onWriteUp={process.env.WRITE_UP_ON ? (d, roof) => api.writeUpDefect(estimateId, d, actionLabel === "Corrected", { roof, otherDefects: others, scope: parsed.notes }) : undefined}
            jobRoof={jobRoof}
            onDelete={(id) => run("defect", async () => {
              await api.deleteDefect(estimateId, id);
              const res = await reports.defectRemoved(estimateId, id);
              if (res !== "done") showToast(res === "left" ? "Removed here. The office has to take it off the estimate." : "Removed here. Submit again to take it off the estimate.");
            }, ["defects", "photos"])}
            onAddPhotos={(defectId, tag, files) =>
              run("photo", async () => {
                for (const file of files) await api.addPhoto(estimateId, file, tag, defectId);
              }, ["photos"])
            }
            onClose={() => router.back()}
          />
        </div>
        <PhotoViewer photos={photos} start={viewer} onClose={() => setViewer(null)} srcFor={srcFor} />
        {toast}
      </div>
    );
  }

  const brief = job.details?.trim() ? (
    <p className="whitespace-pre-line border-b border-[var(--doc-line)] py-3 text-[14.5px] leading-[1.45] text-[var(--doc-label)]">{job.details}</p>
  ) : null;

  const defectsBlock = (
    <section aria-labelledby="defects-title" className="mt-2">
      <div className="flex items-center justify-between">
        <h2 id="defects-title" className={EYEBROW}>
          Defects
          {canEdit && <span className={HINT}> · In the customer&apos;s report</span>}
        </h2>
        {canEdit && (
          <button type="button" onClick={() => setParam("defect", "new", true)} className="inline-flex min-h-11 items-center px-1 text-[15px] font-bold text-[var(--doc-accent-strong)]">
            + Add defect
          </button>
        )}
      </div>
      {defects.length ? (
        <DefectRows defects={defects} photos={photos} actionLabel={actionLabel} srcFor={srcFor} onOpen={(id) => setParam("defect", id, true)} />
      ) : (
        <p className="border-b border-[var(--doc-line)] pb-3 text-[14px] text-[var(--doc-muted)]">{canEdit ? "None yet." : "The field agent hasn't logged any defects."}</p>
      )}
    </section>
  );

  const scopeBlock = (
    <section aria-labelledby="sheet-title" className="mt-5">
      <h2 id="sheet-title" className={`${EYEBROW} mb-2`}>
        {sheet.canEdit ? "Scope" : "Scope · from the field agent"}
        {sheet.canEdit && <span className={HINT}> · Goes on the estimate</span>}
      </h2>
      {sheet.conflict && (
        <div role="alert" className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-3 py-2 text-[13px] text-[var(--doc-notice-text)]">
          <span>{sheet.conflictBy ?? "Someone"} changed this sheet. You&apos;re seeing their version.</span>
          <span className="flex gap-3 font-semibold">
            <button type="button" onClick={sheet.keepTheirs} className="min-h-9">Use theirs</button>
            <button type="button" onClick={sheet.keepMine} className="min-h-9 underline underline-offset-2">Keep my version</button>
          </span>
        </div>
      )}
      {!sheet.ready ? (
        <div className="py-8 text-center text-[13px] text-[var(--doc-muted)]">Loading sheet…</div>
      ) : !sheet.canEdit && !sheet.body.trim() ? (
        <p className="py-3 text-[14px] text-[var(--doc-muted)]">The field agent hasn&apos;t written up this job yet.</p>
      ) : (
        <ShorthandEditor
          ref={editorRef}
          value={sheet.body}
          onChange={sheet.setBody}
          tags={parsed.tags}
          readOnly={!sheet.canEdit}
          placeholder={"Replaced pipe boot on north slope\nm 145          materials $145\n2 i @ 75       2 items at $75\n2 15882        catalog SKU 15882\nlabor 6 @ 65   6 hrs at $65/hr\ntravel 1.5     1.5 hrs travel"}
          footer={officeSummary && officeLines}
        />
      )}
      {sheet.ready && sheet.canEdit && <ScopeAddLine onAdd={addToScope} />}
      {sheet.canEdit && parsed.unknownSkus.length > 0 && (
        <p className="mt-1.5 text-[12.5px] text-[var(--doc-danger)]">
          Not in the catalog: {parsed.unknownSkus.join(", ")}. Check the SKU, or write it as “1 i = price”.
        </p>
      )}
      {sheet.canEdit && saveLabel && (
        <div className={`mt-1 text-right text-[12.5px] ${sheet.state === "error" ? "text-[var(--doc-danger)]" : "text-[var(--doc-muted)]"}`}>
          {saveLabel}
          {sheet.state === "error" && (
            <button type="button" onClick={sheet.retry} className="ml-2 font-semibold text-[var(--doc-accent-strong)]">Retry</button>
          )}
        </div>
      )}
    </section>
  );

  const tallyBlock = showMoney && (
    <section className="mt-5" aria-labelledby="tally-title">
      <div className="mb-1 flex items-center justify-between">
        <h2 id="tally-title" className={EYEBROW}>Job tally</h2>
        <button type="button" onClick={() => setRatesOpen(true)} className="min-h-9 text-[12.5px] font-semibold text-[var(--doc-accent-strong)]">
          Rates · {sheet.rates.techs} {sheet.rates.techs === 1 ? "tech" : "techs"}
        </button>
      </div>
      {costLines}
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
              await api.addNote(estimateId, summaryText(parsed, rates, totals));
              showToast("Posted to job notes");
            }, ["notes"])
          }
          className="min-h-11 rounded-lg border border-[var(--doc-line)] px-3 text-[13px] font-semibold text-[var(--doc-label)] hover:border-[var(--doc-accent)] disabled:opacity-40"
        >
          {busy === "summary-note" ? "Posting…" : "Post to notes"}
        </button>
      </div>
    </section>
  );

  /** A folded row: tap to open its list in place. */
  const fold = (key: Section, label: string, value: string, body: React.ReactNode, hint?: string) => (
    <div key={key} className="border-b border-[var(--doc-line)]">
      <button type="button" aria-expanded={section === key} onClick={() => setParam("open", section === key ? null : key)} className="flex min-h-[52px] w-full items-center gap-3 text-left">
        <span className="min-w-0 flex-1 text-[15px] font-semibold">
          {label}
          {hint && <span className={HINT}> · {hint}</span>}
        </span>
        {value && <span className="text-[14px] tabular-nums text-[var(--doc-muted)]">{value}</span>}
        <span aria-hidden className={`text-[18px] text-[var(--doc-muted)] transition-transform ${section === key ? "rotate-90" : ""}`}>›</span>
      </button>
      {section === key && <div className="pb-3">{body}</div>}
    </div>
  );

  const photosBody = (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        {(["before", "after"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              photoTag.current = t;
              fileRef.current?.click();
            }}
            disabled={busy !== null}
            className="min-h-12 rounded-[10px] border border-dashed border-[var(--doc-line)] text-[15px] font-bold text-[var(--doc-accent-strong)] disabled:opacity-50"
          >
            {busy === "photo" ? "Saving…" : t === "before" ? "+ Before" : "+ After"}
          </button>
        ))}
      </div>
      {jobPhotos.length > 0 && (
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {jobPhotos.map((p) => (
            <button key={p.id} type="button" onClick={() => openPhoto(p)} className="relative aspect-square overflow-hidden rounded-lg bg-[var(--doc-tint)]" aria-label={`Open ${p.photoType} photo`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={srcFor(p)} alt="" className="size-full object-cover" loading="lazy" />
              <TagBadge tag={p.photoType} />
            </button>
          ))}
        </div>
      )}
    </>
  );

  const notesBody = (
    <>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const body = note.trim();
          if (!body) return;
          setNoteError(null);
          void run("note", async () => {
            try {
              await api.addNote(estimateId, body);
            } catch (err) {
              // Shown under the box, not at the top of the page where the agent can't see it.
              setNoteError(navigator.onLine ? `Not posted. ${plainError(err, "Your note is kept on this phone. Tap Post to try again.")}` : "No signal. Your note is kept on this phone. Tap Post when you're back online.");
              return;
            }
            setNote("");
          }, ["notes"]);
        }}
      >
        <textarea
          rows={2}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setNoteError(null);
          }}
          placeholder="Add a note…"
          aria-label="New note"
          className="field-sizing-content min-h-[70px] min-w-0 flex-1 rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-field)] px-3 py-2.5 text-[15px] focus:border-[var(--doc-accent-strong)] focus:outline-none"
        />
        <button type="submit" disabled={busy !== null} className="min-h-12 self-end rounded-[10px] bg-[var(--doc-accent)] px-4 text-[14px] font-semibold text-white disabled:opacity-60">
          {busy === "note" ? "…" : "Post"}
        </button>
      </form>
      {noteError && <p role="alert" className="mt-1.5 text-[13px] text-[var(--doc-danger)]">{noteError}</p>}
      {shownNotes.map((n) => (
        <div key={n.id} className="mt-2 border-t border-[var(--doc-line)] pt-2">
          <div className="text-[12.5px] text-[var(--doc-muted)]">
            <b className="font-semibold text-[var(--doc-ink)]">{n.mine ? "You" : n.author}</b> · {when(n.createdAt)}
          </div>
          <p className="mt-0.5 whitespace-pre-line text-[14.5px] leading-[1.4]">{n.body}</p>
        </div>
      ))}
    </>
  );

  const expensesBody = (
    <>
      {chargeOffer !== null && (
        <div role="status" className="mb-2 flex items-center justify-between gap-3 rounded-lg bg-[var(--doc-tint)] px-3 py-1 text-[14px]">
          <span>Also charge {money(chargeOffer)}?</span>
          <span className="flex shrink-0 gap-3 font-semibold">
            <button
              type="button"
              onClick={() => {
                addToScope(`m ${chargeOffer.toFixed(2)}`);
                setChargeOffer(null);
                showToast("Added to Scope");
              }}
              className="min-h-11 text-[var(--doc-accent-strong)]"
            >
              Add to Scope
            </button>
            <button type="button" onClick={() => setChargeOffer(null)} className="min-h-11 text-[var(--doc-muted)]">
              No
            </button>
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={() => {
          setEditingExpense(null);
          setExpenseOpen(true);
        }}
        className="min-h-12 w-full rounded-[10px] border border-dashed border-[var(--doc-line)] text-[15px] font-bold text-[var(--doc-accent-strong)]"
      >
        + Add expense
      </button>
      {expenses.map((x) => (
        <button
          key={x.id}
          type="button"
          onClick={() => {
            setEditingExpense(x);
            setExpenseOpen(true);
          }}
          aria-label={`Edit expense: ${x.description || x.category || "Expense"}, ${money(x.amount)}`}
          className="mt-1 flex min-h-12 w-full items-center justify-between gap-3 border-t border-[var(--doc-line)] py-2 text-left"
        >
          <span className="min-w-0">
            <span className="block truncate text-[14.5px]">{x.description || x.category || "Expense"}</span>
            <span className="block text-[12.5px] text-[var(--doc-muted)]">
              {x.paidBy === "company" ? "Company paid" : "Pay me back"}
              {x.receiptUrl ? " · receipt" : ""}
            </span>
          </span>
          <b className="shrink-0 text-[14.5px] font-semibold tabular-nums">{money(x.amount)}</b>
        </button>
      ))}
    </>
  );

  const expenseTotal = expenses.reduce((a, x) => a + x.amount, 0);
  const r = rates;
  const ratesLine = `${r.techs} ${r.techs === 1 ? "tech" : "techs"} · ${r.laborHours + r.travelHours} hrs · $${r.laborRate}/hr`;
  // On a phone Scope sits between these two groups, so Photos and Notes are on the first screen.
  const quickFolds = (
    <div className={phase === "before" || brief ? "" : "border-[var(--doc-line)] lg:mt-5 lg:border-t"}>
      {phase !== "before" && fold("photos", "Photos", jobPhotos.length ? String(jobPhotos.length) : "", photosBody)}
      {fold("notes", "Notes", shownNotes.length ? String(shownNotes.length) : "", notesBody, canEdit ? "Office and crew only" : undefined)}
    </div>
  );
  const costFolds = canEdit && (
    <div className={phase === "before" ? "" : "mt-5 border-t border-[var(--doc-line)] lg:mt-0 lg:border-t-0"}>
      {canEdit && fold("expenses", "Expenses", expenses.length ? money(expenseTotal) : "", expensesBody)}
      {canEditRates && phase !== "before" && !showMoney && (
        <button type="button" onClick={() => setRatesOpen(true)} className={ROW}>
          <span className="flex-1 text-[15px] font-semibold">Rates &amp; hours</span>
          <span className="text-[14px] tabular-nums text-[var(--doc-muted)]">{ratesLine}</span>
          <span aria-hidden className="text-[18px] text-[var(--doc-muted)]">›</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="text-[var(--doc-ink)]">
      {/* Job bar: title, then one line of status and address. On desktop it also holds the next step. */}
      <div className="-mx-4 -mt-6 mb-1 border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 sm:-mx-6 sm:px-6 lg:sticky lg:top-14 lg:z-20 lg:-mx-8 lg:mb-3 lg:px-8">
        <div className="mx-auto flex max-w-[1180px] items-center gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <Link href={backHref} aria-label="Back to Today" className="-ml-3 -mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-[20px] font-semibold text-[var(--doc-accent-strong)] lg:-ml-1 lg:mr-0 lg:min-h-0 lg:min-w-0 lg:pt-[7px] lg:text-[14px]">
              ‹<span className="ml-1 hidden lg:inline">Today</span>
            </Link>
            <div className="min-w-0 flex-1 pt-2 lg:pt-1.5">
              <h1 className="truncate text-[17px] font-bold leading-tight tracking-[-0.01em]">
                {ticketShort(ticket?.type) && (
                  <span className="mr-2 align-[1px] text-[10.5px] font-bold tracking-[0.08em] text-[var(--doc-label)]">{ticketShort(ticket?.type)}</span>
                )}
                {job.title}
              </h1>
              <div className="mt-0.5 flex min-w-0 items-center gap-x-1.5 whitespace-nowrap text-[13px] text-[var(--doc-muted)]">
                {statusLine && <span className="shrink-0">{statusLine}</span>}
                {phase === "done" && sheet.canEdit && (
                  <button type="button" disabled={busy !== null} onClick={() => setStatus("started")} className="inline-flex min-h-8 shrink-0 items-center font-bold text-[var(--doc-accent-strong)]">
                    {busy === "status:started" ? "…" : "Undo"}
                  </button>
                )}
                {job.address && (
                  <span className={`min-w-0 truncate ${phase === "before" ? "" : "hidden lg:block"}`}>
                    {statusLine ? "· " : ""}
                    {job.address}
                  </span>
                )}
                {/* Phone, once started: the address itself opens directions. */}
                {phase !== "before" && job.address && (
                  <a href={directionsUrl(job.address)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${job.address}`} className="-my-1.5 inline-flex min-h-11 min-w-0 items-center font-semibold text-[var(--doc-accent-strong)] lg:hidden">
                    <span className="truncate">{statusLine ? "· " : ""}{job.address}</span>
                  </a>
                )}
                {phase !== "before" && job.address && (
                  <a href={directionsUrl(job.address)} target="_blank" rel="noopener noreferrer" className="hidden min-h-8 shrink-0 items-center font-semibold text-[var(--doc-accent-strong)] lg:inline-flex">
                    · Directions
                  </a>
                )}
                {phase !== "before" && telHref && (
                  <a href={telHref} className="inline-flex min-h-8 shrink-0 items-center font-semibold text-[var(--doc-accent-strong)]">
                    · Call {clientFirst ?? "client"}
                  </a>
                )}
                {crewLine && <span className="hidden shrink-0 lg:inline">· {crewLine}</span>}
              </div>
            </div>
          </div>
          <div className="hidden shrink-0 items-center gap-4 lg:flex">{actions}</div>
        </div>
      </div>

      {reportState === "needs_changes" && (
        <div role="alert" className="mx-auto my-3 max-w-[1180px] rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-[13.5px]">
          <span className="font-bold text-danger">Office sent this back.</span> {report?.returnNote ?? "Check the report and submit again."}
        </div>
      )}
      {error && <div role="alert" className="mx-auto my-3 max-w-[1180px] rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      {phase === "before" ? (
        <div className="mx-auto max-w-[760px]">
          {(job.address || telHref) && (
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              {job.address && (
                <a href={directionsUrl(job.address)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center justify-center rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-surface)] text-[15px] font-bold text-[var(--doc-accent-strong)]">
                  Directions
                </a>
              )}
              {telHref && (
                <a href={telHref} className="inline-flex min-h-12 items-center justify-center rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-surface)] text-[15px] font-bold text-[var(--doc-accent-strong)]">
                  Call {clientFirst ?? "client"}
                </a>
              )}
            </div>
          )}
          {crewLine && <p className="mt-3 text-[13.5px] text-[var(--doc-muted)]">{crewLine}</p>}
          {brief}
          {quickFolds}
          {costFolds}
        </div>
      ) : (
        <div className="mx-auto grid max-w-[1180px] grid-cols-1 items-start gap-x-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
          {/* Phone: both columns dissolve (contents) into one, ordered defects, photos and notes, scope, costs. */}
          <div className="contents lg:block lg:min-w-0">
            <div className="order-1 min-w-0">
              {gaps.length > 0 && (
                <section aria-labelledby="gaps-title" className="mt-3">
                  <h2 id="gaps-title" className={EYEBROW}>Before you submit</h2>
                  {gaps.map((g) => (
                    <button key={g.label} type="button" onClick={() => setParam("defect", g.defectId, true)} className={ROW}>
                      <span className="flex-1 text-[15px] font-semibold">{g.label}</span>
                      <span aria-hidden className="text-[18px] text-[var(--doc-muted)]">›</span>
                    </button>
                  ))}
                </section>
              )}
              {phase === "done" && reportState && (
                <button type="button" onClick={() => setParam("view", "report", true)} className={`${ROW} ${gaps.length ? "" : "mt-3"}`}>
                  <span className="flex-1 text-[15px] font-semibold">Preview report</span>
                  <span className="text-[14px] text-[var(--doc-muted)]">What the office sees</span>
                  <span aria-hidden className="text-[18px] text-[var(--doc-muted)]">›</span>
                </button>
              )}
              <div className="lg:hidden">{brief}</div>
              {defectsBlock}
            </div>
            <div className="order-3 min-w-0">{scopeBlock}</div>
          </div>
          <div className="contents lg:sticky lg:top-[136px] lg:block lg:min-w-0">
            <div className="hidden lg:block">{brief}</div>
            <div className="order-2 min-w-0">{quickFolds}</div>
            <div className="order-4 min-w-0">
              {tallyBlock}
              {costFolds}
            </div>
          </div>
        </div>
      )}

      {ticket?.type === "inspection" && (
        <details className="mx-auto mt-4 max-w-[1180px] text-[12px] leading-[1.45] text-[var(--doc-muted)]">
          <summary className="min-h-9 cursor-pointer py-2 font-semibold text-[var(--doc-label)]">Fine print</summary>
          <p className="whitespace-pre-line">{ticket.disclaimer || DEFAULT_INSPECTION_DISCLAIMER}</p>
        </details>
      )}

      {/* Phone: the next step sits at the bottom; the app's bottom nav is hidden on this page (lib/layout/mobileBottomNav). */}
      <div aria-hidden className="h-20 lg:hidden" />
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-[var(--doc-line)] bg-[var(--doc-surface)] px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6 lg:hidden">
        {actions}
      </div>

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
            }, ["photos"]);
          }
        }}
      />

      {canEditRates && (
        <RatesDialog
          open={ratesOpen}
          rates={sheet.rates} fromScope={parsed}
          onClose={() => setRatesOpen(false)}
          onSave={(r) => {
            sheet.setRates(r);
            setRatesOpen(false);
          }}
        />
      )}
      <Modal open={askClockOut} onClose={() => setAskClockOut(false)} title="Clock out too?">
        <div className="mx-auto max-w-sm">
          <p className="text-[14px] text-[var(--doc-label)]">You&apos;re still on the clock for this job{clockState.shift?.startedAt ? `, since ${clock(clockState.shift.startedAt)}` : ""}.</p>
          <div className="mt-4 grid gap-2">
            <button
              type="button"
              onClick={() => {
                setAskClockOut(false);
                void clockState.act();
                void setStatus("done");
              }}
              className={PRIMARY}
            >
              Mark done and clock out
            </button>
            <button
              type="button"
              onClick={() => {
                setAskClockOut(false);
                void setStatus("done");
              }}
              className="min-h-12 rounded-[10px] border border-[var(--doc-line)] px-4 text-[15px] font-bold text-[var(--doc-ink)]"
            >
              Mark done, stay clocked in
            </button>
          </div>
        </div>
      </Modal>
      {toast}

      <PhotoViewer photos={photos} start={viewer} onClose={() => setViewer(null)} srcFor={srcFor} />
      <AddExpenseSheet
        open={expenseOpen}
        jobName={job.projectName ?? job.title}
        expense={editingExpense}
        recorded={expenses}
        onClose={closeExpense}
        onDelete={
          editingExpense
            ? async () => {
                await api.deleteExpense(editingExpense.id);
                closeExpense();
                await refresh(["expenses"]);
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
            // Not when that amount is already a materials line in Scope.
            const inScope = parsed.entries.some((e) => e.kind === "MAT" && e.price === input.amount);
            setChargeOffer(sheet.canEdit && input.category === "materials" && !inScope ? input.amount : null);
          }
          setExpenseOpen(false);
          setEditingExpense(null);
          await refresh(["expenses"]);
        }}
      />
    </div>
  );
}
