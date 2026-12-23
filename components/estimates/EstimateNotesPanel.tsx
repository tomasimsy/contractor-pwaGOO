"use client";

/**
 * Free-text internal staff notes on an estimate — reads/writes
 * estimate_notes (supabase/migrations/20260812111600_estimate_notes.sql,
 * 20260812114200_estimate_notes_edit.sql) directly via the browser
 * Supabase client (RLS-scoped to the caller's own company). Visually
 * mirrors the Activity Timeline section right below it in
 * EstimateDetail.tsx, but the two are opposite in kind: Activity is
 * system-generated status history (read-only); this is staff-written
 * freeform notes (add/edit/delete).
 */
import { buttonClass } from "@/components/ui/Button";
import { useCallback, useEffect, useState } from "react";
import { StickyNote, Loader2, Trash2, Pencil, Plus, ChevronDown } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { listEstimateNotes, addEstimateNote, updateEstimateNote, deleteEstimateNote, type EstimateNote } from "@/lib/notes/estimateNotes";
import { displayDateTime } from "@/lib/formatDate";

function formatWhen(iso: string): string {
  return displayDateTime(iso);
}

/** What someone was typing when they left the panel, by estimate. Flipping to
 * the next estimate or pressing Back must not throw a half-written note away. */
const unsaved = new Map<string, { draft: string; editingId: string | null; editDraft: string }>();

export function EstimateNotesPanel({
  companyId,
  estimateId,
  currentUserId,
  currentUserLabel,
  embedded = false,
}: {
  companyId: string;
  estimateId: string;
  currentUserId: string | null;
  currentUserLabel: string | null;
  /** Always open, with no frame or heading: for a tab that is only this. */
  embedded?: boolean;
}) {
  const kept = unsaved.get(estimateId);
  const [notes, setNotes] = useState<EstimateNote[] | null>(null);
  const [draft, setDraft] = useState(kept?.draft ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(kept?.editingId ?? null);
  const [editDraft, setEditDraft] = useState(kept?.editDraft ?? "");
  const [editSaving, setEditSaving] = useState(false);
  // Collapsed by default, same as the Activity Timeline below it.
  const [open, setOpen] = useState(embedded || !!kept);

  useEffect(() => {
    if (draft.trim() || editingId) unsaved.set(estimateId, { draft, editingId, editDraft });
    else unsaved.delete(estimateId);
  }, [estimateId, draft, editingId, editDraft]);

  const load = useCallback(async () => {
    const knownUsers = currentUserId && currentUserLabel ? { [currentUserId]: currentUserLabel } : {};
    setNotes(await listEstimateNotes(supabase, estimateId, knownUsers));
  }, [estimateId, currentUserId, currentUserLabel]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function handleAdd() {
    if (!draft.trim() || saving) return;
    setSaving(true);
    setError(null);
    const result = await addEstimateNote(supabase, { companyId, estimateId, body: draft, createdBy: currentUserId });
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDraft("");
    await load();
  }

  async function handleDelete(noteId: string) {
    setDeletingId(noteId);
    const result = await deleteEstimateNote(supabase, { noteId, deletedBy: currentUserId });
    setDeletingId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
  }

  function startEdit(note: EstimateNote) {
    setEditingId(note.id);
    setEditDraft(note.body);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft("");
  }

  async function saveEdit(noteId: string) {
    if (!editDraft.trim() || editSaving) return;
    setEditSaving(true);
    const result = await updateEstimateNote(supabase, { noteId, body: editDraft, updatedBy: currentUserId });
    setEditSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setEditingId(null);
    setEditDraft("");
    await load();
  }

  return (
    <section className={embedded ? undefined : "rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)]"}>
      {/* Header — the whole row toggles the notes open and closed */}
      {!embedded && (
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`flex w-full items-center justify-between min-h-11 px-4 py-2.5 text-left ${open ? "border-b border-[var(--doc-line)]" : ""}`}
      >
        <h2 className="flex items-center gap-2 font-[family-name:var(--font-doc-display)] text-[15px] font-semibold text-[var(--doc-ink)]">
          <StickyNote className="size-3.5 text-[var(--doc-accent-strong)]" /> Notes
        </h2>
        <span className="flex items-center gap-2 text-[11px] font-medium text-[var(--doc-hint)]">
          {notes?.length || 0}
          <ChevronDown aria-hidden="true" className={`size-4 text-[var(--doc-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      )}

      {/* Content */}
      {open && (
      <div className={embedded ? undefined : "p-3.5"}>
        {/* Add Note */}
        <div className="mb-3 space-y-1.5">
          <div className="relative">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a note…"
              aria-label="New note"
              rows={embedded ? 3 : 2}
              className="block w-full resize-none rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 pr-20 text-sm text-[var(--doc-ink)] placeholder:text-[var(--doc-hint)] focus:border-[var(--doc-accent)] focus:bg-[var(--doc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--doc-accent)]/20 transition-all"
            />
            <button
              type="button"
              onClick={handleAdd}
              disabled={!draft.trim() || saving}
              className={buttonClass("primary", "absolute bottom-2 right-2 h-7 px-2.5 text-xs")}
            >
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              Add
            </button>
          </div>
          {error && <p className="text-[11px] text-[var(--doc-danger)] font-medium">{error}</p>}
        </div>

        {/* Notes List */}
        {notes === null ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="size-5 animate-spin text-[var(--doc-hint)]" />
          </div>
        ) : notes.length === 0 ? (
          <div className="py-8 text-center">
            <StickyNote className="mx-auto size-8 text-[var(--doc-hint)]" strokeWidth={1.5} />
            <p className="mt-2 text-sm font-medium text-[var(--doc-hint)]">No notes yet</p>
            <p className="text-xs text-[var(--doc-hint)]">Add your first note above</p>
          </div>
        ) : (
          <div className={embedded ? "space-y-2" : "space-y-2 max-h-64 overflow-y-auto pr-1"}>
            {notes.map((note) => {
              const isEditing = editingId === note.id;
              return (
                <div
                  key={note.id}
                  className="rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] p-3 transition-all hover:border-[var(--doc-line)] hover:shadow-sm"
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        rows={2}
                        autoFocus
                        className="w-full resize-none rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 text-sm text-[var(--doc-ink)] focus:border-[var(--doc-accent)] focus:bg-[var(--doc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--doc-accent)]/20 transition-all"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={cancelEdit}
                          className={buttonClass("secondary", "h-11 px-2.5 text-xs lg:h-7")}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(note.id)}
                          disabled={!editDraft.trim() || editSaving}
                          className={buttonClass("primary", "h-11 px-2.5 text-xs lg:h-7")}
                        >
                          {editSaving ? <Loader2 className="size-3.5 animate-spin" /> : "Save"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm text-[var(--doc-ink)] leading-relaxed">{note.body}</p>
                      <div className="mt-2 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-[11px] text-[var(--doc-muted)]">
                          <span className="font-semibold text-[var(--doc-ink)]">
                            {note.authorName ?? "Team Member"}
                          </span>
                          <span className="text-[var(--doc-hint)]">·</span>
                          <span>{formatWhen(note.createdAt)}</span>
                          {note.updatedAt && (
                            <span className="text-[var(--doc-hint)]">(edited)</span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => startEdit(note)}
                            aria-label="Edit note"
                            className="inline-flex h-11 w-9 items-center justify-center rounded lg:size-7 text-[var(--doc-hint)] hover:bg-[var(--doc-tint)] hover:text-[var(--doc-ink)]/70 transition-all"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(note.id)}
                            disabled={deletingId === note.id}
                            aria-label="Delete note"
                            className="inline-flex h-11 w-9 items-center justify-center rounded lg:size-7 text-[var(--doc-hint)] hover:bg-[var(--doc-danger-tint)] hover:text-[var(--doc-danger)] transition-all disabled:opacity-50"
                          >
                            {deletingId === note.id ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="size-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}
    </section>
  );
}
