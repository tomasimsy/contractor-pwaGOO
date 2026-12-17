"use client";

/**
 * Field job page: one job, as the person on it sees it. Status buttons
 * (On the way, Started, Done) for the day, job details, photos from the
 * camera, a notes feed, the field agent's own expenses, and clock in for
 * crew. No prices. Everything goes through the field_job_* RPCs, which
 * check the person is on the job.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import { PhotoViewer } from "@/components/field/PhotoViewer";
import { FieldClockBar } from "@/components/fieldJob/FieldClockBar";
import { AddExpenseSheet } from "@/components/fieldJob/AddExpenseSheet";
import {
  FIELD_STATUSES,
  FIELD_STATUS_LABEL,
  fieldJobApi,
  fieldPhotoUrl,
  type FieldExpense,
  type FieldJob,
  type FieldNote,
  type FieldPhoto,
  type FieldStatus,
} from "@/lib/fieldJob";
import { dayOfLabel, toLocalDate } from "@/lib/fieldDay";

const CARD = "mb-2.5 rounded-[14px] border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3.5 py-3";
const CARD_TITLE = "mb-2 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--doc-muted)]";

/** Owner's wording (Dec 17 2026), shown at the bottom of a field agent's job page. */
const EXPENSE_RULES = [
  { label: "Field agent", text: "can edit or delete only their own expenses, and only on jobs they're assigned to." },
  { label: "Paid back", text: "locked. Only the office can change it." },
  { label: "Job finished", text: "locked once the office marks the job complete or closes it out. The field agent tapping Done doesn't lock it." },
  { label: "Delete", text: "a soft delete that records who removed it, so the office can restore it." },
  { label: "Field lead and crew", text: "no direct access to expenses. Crew can't add, edit or delete." },
  { label: "Office and admin", text: "unchanged. Deleting a paid-back expense is blocked only in the app, not the database." },
];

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
  const estimateId = params.id as string;
  const day = search.get("day") || toLocalDate(new Date());
  const { profile } = useAuth();
  const api = useMemo(() => fieldJobApi(supabase), []);

  const [job, setJob] = useState<FieldJob | null>(null);
  const [notes, setNotes] = useState<FieldNote[]>([]);
  const [photos, setPhotos] = useState<FieldPhoto[]>([]);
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
      const [n, p, x] = await Promise.all([api.notes(estimateId), api.photos(estimateId), j.canAddExpense ? api.expenses(estimateId) : Promise.resolve([])]);
      setNotes(n);
      setPhotos(p);
      setExpenses(x);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load this job.");
    } finally {
      setLoading(false);
    }
  }, [api, estimateId, day]);

  useEffect(() => {
    if (!profile) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [profile, load]);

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
  const sub = [job.address, job.clientName].filter(Boolean).join(" · ");
  const myName = profile?.fullName?.trim() || null;
  const others = job.crew.filter((n) => n !== myName);

  return (
    <div className="mx-auto max-w-xl text-[var(--doc-ink)]">
      <Link href={backHref} className="mb-2.5 inline-flex min-h-9 items-center text-[15px] font-semibold text-[var(--doc-accent-strong)]">
        ‹ Today
      </Link>
      <h1 className="text-[22px] font-bold leading-tight tracking-[-0.01em]">{job.title}</h1>
      {sub && <div className="mt-1 text-[14px] text-[var(--doc-muted)]">{sub}</div>}
      {dayLabel && <div className="mt-0.5 text-[13px] text-[var(--doc-muted)]">{dayLabel}</div>}
      {(myName || job.assignedBy) && (
        <div className="mt-2 border-t border-[var(--doc-line)] pt-2 text-[13px] text-[var(--doc-muted)]">
          {myName && <b className="font-semibold text-[var(--doc-ink)]">{myName}</b>}
          {myName && job.assignedBy && " · "}
          {job.assignedBy && <>assigned by <b className="font-semibold text-[var(--doc-ink)]">{job.assignedBy}</b></>}
          {others.length > 0 && <div className="mt-0.5">Also on this job: {others.join(", ")}</div>}
        </div>
      )}

      {(job.address || job.clientPhone) && (
        <div className="mt-2.5 flex gap-2">
          {job.address && (
            <a href={directionsUrl(job.address)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 flex-1 items-center justify-center rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-surface)] text-[14px] font-semibold">
              Directions
            </a>
          )}
          {job.clientPhone && (
            <a href={`tel:${job.clientPhone.replace(/[^\d+]/g, "")}`} className="flex min-h-11 flex-1 items-center justify-center rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-surface)] text-[14px] font-semibold">
              Call client
            </a>
          )}
        </div>
      )}

      <div className="mt-3.5 grid grid-cols-3 gap-1.5 rounded-[14px] border border-[var(--doc-line)] bg-[var(--doc-surface)] p-[5px]" role="radiogroup" aria-label="Job status today">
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
              className={`min-h-12 rounded-[10px] text-[14px] font-semibold transition-colors ${on ? "bg-[var(--doc-accent)] text-white" : "text-[var(--doc-label)] hover:bg-[var(--doc-tint)]"}`}
            >
              {busy === `status:${s.key}` ? "…" : s.label}
            </button>
          );
        })}
      </div>
      <div className="mb-3 mt-1.5 text-center text-[12px] text-[var(--doc-muted)]">
        {job.status && job.statusAt ? `${FIELD_STATUS_LABEL[job.status]} ${clock(job.statusAt)} by ${job.statusBy ?? "someone"}` : "Tap a status when you head out, start and finish."}
      </div>

      {error && <div role="alert" className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      <section className={CARD}>
        <h2 className={CARD_TITLE}>
          Photos {photos.length > 0 && <span className="normal-case tracking-normal text-[var(--doc-hint)]">{photos.length}</span>}
        </h2>
        <div className="grid grid-cols-4 gap-1.5">
          {photos.slice(0, 7).map((p, i) => (
            <button key={p.id} type="button" onClick={() => setViewer(i)} className="aspect-square overflow-hidden rounded-lg bg-[var(--doc-tint)]" aria-label={`Open photo ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fieldPhotoUrl(estimateId, p.storagePath)} alt="" className="size-full object-cover" loading="lazy" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy !== null}
            className="flex aspect-square flex-col items-center justify-center rounded-lg border border-dashed border-[var(--doc-line)] text-[12px] font-semibold leading-tight text-[var(--doc-accent-strong)]"
          >
            {busy === "photo" ? "Saving…" : <>+ Add<br />photo</>}
          </button>
        </div>
        {photos.length > 7 && (
          <button type="button" onClick={() => setViewer(0)} className="mt-2 text-[13px] font-semibold text-[var(--doc-accent-strong)]">
            See all {photos.length}
          </button>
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
                for (const file of files) await api.addPhoto(estimateId, file);
              });
            }
          }}
        />
      </section>

      <section className={CARD}>
        <h2 className={CARD_TITLE}>Notes</h2>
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
          <div className="border-t border-[var(--doc-line)] py-2 first:border-t-0">
            <div className="text-[12.5px] text-[var(--doc-muted)]">
              <b className="font-semibold text-[var(--doc-ink)]">Job details</b> · from the office{job.assignedBy ? `, ${job.assignedBy}` : ""}
            </div>
            <p className="mt-0.5 whitespace-pre-line text-[14px] leading-[1.4]">{job.details}</p>
          </div>
        )}
        {notes.map((n) => (
          <div key={n.id} className="border-t border-[var(--doc-line)] py-2 first:border-t-0">
            <div className="text-[12.5px] text-[var(--doc-muted)]">
              <b className="font-semibold text-[var(--doc-ink)]">{n.mine ? "You" : n.author}</b> · {when(n.createdAt)}
            </div>
            <p className="mt-0.5 whitespace-pre-line text-[14px] leading-[1.4]">{n.body}</p>
          </div>
        ))}
      </section>

      {job.canAddExpense && (
        <section className={CARD}>
          <h2 className={CARD_TITLE}>
            Expenses
            <button
              type="button"
              onClick={() => {
                setEditingExpense(null);
                setExpenseOpen(true);
              }}
              className="min-h-9 text-[13px] font-semibold normal-case tracking-normal text-[var(--doc-accent-strong)]">
              + Add expense
            </button>
          </h2>
          {expenses.length === 0 ? (
            <p className="text-[13px] text-[var(--doc-muted)]">Materials, fuel or dump fees you pay for go here, with the receipt.</p>
          ) : (
            expenses.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => {
                  setEditingExpense(x);
                  setExpenseOpen(true);
                }}
                aria-label={`Edit expense: ${x.description || x.category || "Expense"}, ${money(x.amount)}`}
                className="flex min-h-11 w-full items-baseline justify-between gap-3 border-t border-[var(--doc-line)] py-2 text-left first:border-t-0"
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
            ))
          )}
        </section>
      )}

      {job.canAddExpense && (
        <section aria-labelledby="expense-rules" className="mt-4 border-t border-[var(--doc-line)] px-1 pb-2 pt-3 text-[12.5px] leading-[1.45] text-[var(--doc-muted)]">
          <h2 id="expense-rules" className="mb-1.5 font-semibold text-[var(--doc-label)]">
            How it behaves now, all enforced in the database:
          </h2>
          <ul className="list-disc space-y-1 pl-4">
            {EXPENSE_RULES.map((r) => (
              <li key={r.label}>
                <b className="font-semibold text-[var(--doc-label)]">{r.label}:</b> {r.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      <FieldClockBar estimateId={estimateId} />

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
