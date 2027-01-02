"use client";

/**
 * Defects on the field job page. The list is plain rows (title, one line of
 * what was found, photo count); tapping a row opens DefectScreen, which holds
 * everything for that defect: Found, Corrected / Recommended repair, its
 * Before and After photos, and Remove. Field agents edit; crew read.
 * No dollars here.
 */
import { useRef, useState } from "react";
import type { FieldDefect, FieldPhoto, PhotoTag } from "@/lib/fieldJob";
import { SAVED_WORDING, matchSavedWording, recommendedText, type SavedWording } from "@/lib/savedWording";
import { roofTypeOf, type RoofType } from "@/lib/fieldReports/jobContext";

const INPUT =
  "w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-field)] px-3 py-2.5 text-[15px] font-normal text-[var(--doc-ink)] focus:border-[var(--doc-accent)] focus:outline-none";
/** The box grows with its text, so nobody accepts wording they can't see. */
const GROW = "field-sizing-content min-h-[70px]";
const LABEL = "block text-[12px] font-bold uppercase tracking-[0.07em] text-[var(--doc-muted)]";

export type DefectDraft = { id: string | null; title: string; found: string; corrected: string };

type DefectWording = Pick<DefectDraft, "title" | "found" | "corrected">;

/**
 * Unsaved typing is kept on this phone until Save works, so a lost signal, the
 * back button or a closed app doesn't lose it. `from` is the saved text it was
 * based on: if the office copy has changed since, the phone copy is dropped.
 */
const EMPTY: DefectDraft = { id: null, title: "", found: "", corrected: "" };
const wording = (d: DefectWording) => JSON.stringify([d.title, d.found, d.corrected]);

function readUnsaved(key: string, saved: DefectDraft): DefectDraft | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as { from: string; draft: DefectDraft } | null;
    return raw && raw.from === wording(saved) && wording(raw.draft) !== raw.from ? raw.draft : null;
  } catch {
    return null;
  }
}

function writeUnsaved(key: string, value: { from: string; draft: DefectDraft } | null) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Private mode or full storage: typing still works, it just isn't kept.
  }
}

/** True when a Service defect still has no Corrected text. */
export function notFixed(d: FieldDefect, actionLabel: string): boolean {
  return actionLabel === "Corrected" && !d.corrected?.trim();
}

export function DefectRows({
  defects,
  photos,
  actionLabel,
  srcFor,
  onOpen,
}: {
  defects: FieldDefect[];
  photos: FieldPhoto[];
  actionLabel: string;
  srcFor: (p: FieldPhoto) => string | undefined;
  onOpen: (id: string) => void;
}) {
  return (
    <ul>
      {defects.map((d) => {
        const mine = photos.filter((p) => p.defectId === d.id);
        const open = notFixed(d, actionLabel);
        const line = [d.corrected?.trim() || d.found?.trim(), mine.length ? `${mine.length} photo${mine.length === 1 ? "" : "s"}` : "no photos"]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={d.id} className="border-b border-[var(--doc-line)]">
            <button type="button" onClick={() => onOpen(d.id)} className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left">
              {mine[0] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={srcFor(mine[0])} alt="" className="size-10 shrink-0 rounded-md bg-[var(--doc-tint)] object-cover" loading="lazy" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-[var(--doc-ink)]">{d.title}</span>
                <span className="block truncate text-[13px] text-[var(--doc-muted)]">{line}</span>
              </span>
              {open ? (
                <span className="shrink-0 text-[11.5px] font-bold uppercase tracking-wide text-[var(--doc-notice-text)]">Not fixed</span>
              ) : (
                <span aria-hidden className="shrink-0 text-[18px] text-[var(--doc-muted)]">›</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function DefectScreen({
  defect,
  photos,
  canEdit,
  busy,
  error,
  unsavedKey,
  actionLabel,
  srcFor,
  onOpenPhoto,
  onSave,
  onWriteUp,
  jobRoof,
  onDelete,
  onAddPhotos,
  onClose,
}: {
  /** null = a new defect. */
  defect: FieldDefect | null;
  photos: FieldPhoto[];
  canEdit: boolean;
  busy: boolean;
  /** The last save or upload problem, shown next to Save where the agent is looking. */
  error: string | null;
  /** Where unsaved typing is kept on this phone. */
  unsavedKey: string;
  actionLabel: string;
  srcFor: (p: FieldPhoto) => string | undefined;
  onOpenPhoto: (p: FieldPhoto) => void;
  /** Resolves with the saved defect's id. */
  onSave: (d: DefectDraft) => Promise<string | null>;
  /** Drafts better wording from what's typed. Missing = not set up. */
  onWriteUp?: (d: DefectDraft, roof: RoofType | null) => Promise<DefectWording>;
  /** The kind of roof the rest of the job points to, if any. */
  jobRoof: RoofType | null;
  onDelete: (id: string) => Promise<void>;
  onAddPhotos: (defectId: string, tag: PhotoTag, files: File[]) => Promise<void>;
  onClose: () => void;
}) {
  const saved: DefectDraft = defect ? { id: defect.id, title: defect.title, found: defect.found ?? "", corrected: defect.corrected ?? "" } : EMPTY;
  const [restored, setRestored] = useState(() => (canEdit ? readUnsaved(unsavedKey, saved) : null));
  const [draft, setDraft] = useState<DefectDraft>(restored ?? saved);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showSaved, setShowSaved] = useState(false);
  /** What the boxes held before the AI filled them, for Undo. */
  const [before, setBefore] = useState<DefectDraft | null>(null);
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tag = useRef<PhotoTag>("before");
  const ignoreTapsUntil = useRef(0);
  // draft.id, not defect.id: a new defect gets its id when its first photo is added.
  const mine = draft.id ? photos.filter((p) => p.defectId === draft.id) : [];
  const dirty = !defect || wording(draft) !== wording(saved);

  function edit(change: Partial<DefectDraft>) {
    const next = { ...draft, ...change };
    setDraft(next);
    writeUnsaved(unsavedKey, { from: wording(saved), draft: next });
  }

  async function save(): Promise<string | null> {
    const id = await onSave(draft);
    if (id) {
      writeUnsaved(unsavedKey, null);
      setRestored(null);
    }
    return id;
  }

  // Saved wording only ever goes into empty boxes, never over what the agent typed.
  const isService = actionLabel === "Corrected";
  // What the agent typed here beats what the rest of the job says.
  const roof = roofTypeOf([`${draft.title}\n${draft.found}`]) ?? jobRoof;
  const offers = showSaved ? SAVED_WORDING : matchSavedWording(draft.title, 3, roof?.group);
  // On a Service job "Corrected" says the work is done, so the agent adds that line with its own tap.
  const savedFix = isService && !draft.corrected.trim() ? SAVED_WORDING.find((w) => w.found === draft.found.trim())?.corrected : undefined;

  function applySaved(w: SavedWording) {
    setShowSaved(false);
    edit({ title: w.title, found: w.found, ...(isService || draft.corrected.trim() ? {} : { corrected: recommendedText(w) }) });
  }

  // The buttons below move up when this one goes away, so a double tap would hit one of them.
  function addSavedFix() {
    edit({ corrected: savedFix });
    ignoreTapsUntil.current = performance.now() + 500;
  }

  async function write() {
    if (!onWriteUp) return;
    setWriting(true);
    setWriteError(null);
    try {
      const w = await onWriteUp(draft, roof);
      setBefore(draft);
      // A saved defect keeps its name: Submit matches estimate areas by it, so a new name would add the defect twice.
      edit({ ...w, title: draft.id ? draft.title : w.title });
    } catch (err) {
      setWriteError(err instanceof Error ? err.message : "Couldn't write that up. Try again, or type it in.");
    } finally {
      setWriting(false);
    }
  }

  async function pick(t: PhotoTag) {
    // A new defect needs an id before photos can hang off it: save it first.
    let id = draft.id;
    if (!id) {
      if (!draft.title.trim()) return;
      id = await save();
      if (!id) return;
      setDraft((d) => ({ ...d, id }));
    }
    tag.current = t;
    fileRef.current?.click();
  }

  // Above the full list so it can be closed without scrolling past it; under the matches otherwise.
  const savedToggle = (
    <button type="button" aria-expanded={showSaved} onClick={() => setShowSaved((v) => !v)} className="min-h-11 text-[14px] font-semibold text-[var(--doc-accent-strong)]">
      {showSaved ? "Hide saved wording" : offers.length ? "All saved wording" : "Use saved wording"}
    </button>
  );

  if (!canEdit) {
    return (
      <div className="space-y-4">
        <div>
          <div className={LABEL}>Found</div>
          <p className="mt-1 whitespace-pre-wrap text-[15px]">{defect?.found || "—"}</p>
        </div>
        <div>
          <div className={LABEL}>{actionLabel}</div>
          <p className="mt-1 whitespace-pre-wrap text-[15px]">{defect?.corrected || "—"}</p>
        </div>
        <Thumbs photos={mine} srcFor={srcFor} onOpen={onOpenPhoto} />
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      aria-busy={writing}
      onClickCapture={(e) => {
        if (performance.now() < ignoreTapsUntil.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.title.trim()) return;
        void save().then((id) => id && onClose());
      }}
    >
      {restored && (
        <p className="flex items-center justify-between gap-3 text-[13px] text-[var(--doc-muted)]">
          Your unsaved text is back.
          <button
            type="button"
            onClick={() => {
              writeUnsaved(unsavedKey, null);
              setRestored(null);
              setBefore(null);
              setDraft(saved);
            }}
            className="min-h-11 shrink-0 text-[14px] font-semibold text-[var(--doc-accent-strong)]"
          >
            {defect ? "Go back to saved" : "Start over"}
          </button>
        </p>
      )}
      <label className={LABEL}>
        Defect
        <input
          autoFocus={!defect}
          className={`${INPUT} mt-1 font-semibold normal-case tracking-normal`}
          placeholder="e.g. Lifted shingles at ridge"
          value={draft.title}
          readOnly={writing}
          onChange={(e) => {
            setShowSaved(false);
            edit({ title: e.target.value });
          }}
        />
      </label>
      {!draft.found.trim() && !writing && (
        <div className="-mt-3">
          {showSaved && savedToggle}
          {offers.length > 0 && (
            <ul aria-label="Saved wording" className="border-b border-[var(--doc-line)]">
              {offers.map((w, i) => (
                <li key={w.title} className="border-t border-[var(--doc-line)] first:border-t-0">
                  {showSaved && w.group !== offers[i - 1]?.group && <h2 className={`${LABEL} px-1 pb-1 pt-4`}>{w.group}</h2>}
                  <button type="button" onClick={() => applySaved(w)} className="flex min-h-12 w-full items-center gap-3 px-1 py-2 text-left hover:bg-[var(--doc-tint)] active:bg-[var(--doc-tint)]">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14.5px] font-semibold text-[var(--doc-ink)]">{w.title}</span>
                      <span className="line-clamp-2 text-[13px] leading-snug text-[var(--doc-muted)]">{w.found}</span>
                    </span>
                    <span className="shrink-0 text-[14px] font-bold text-[var(--doc-accent-strong)]">Use</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!showSaved && savedToggle}
        </div>
      )}
      <label className={LABEL}>
        Found
        <textarea rows={2} className={`${INPUT} ${GROW} mt-1 normal-case tracking-normal`} value={draft.found} readOnly={writing} onChange={(e) => edit({ found: e.target.value })} />
      </label>
      <label className={LABEL}>
        {actionLabel}
        <textarea
          rows={2}
          className={`${INPUT} ${GROW} mt-1 normal-case tracking-normal`}
          placeholder={actionLabel === "Corrected" ? "Leave empty if not fixed yet" : "What should be done"}
          value={draft.corrected}
          readOnly={writing}
          onChange={(e) => edit({ corrected: e.target.value })}
        />
      </label>
      {savedFix && (
        <div className="-mt-1 rounded-lg bg-[var(--doc-tint)] p-3">
          <p className="text-[13px] font-semibold text-[var(--doc-label)]">Already fixed it?</p>
          <p id="saved-fix" className="mt-0.5 text-[15px] leading-snug text-[var(--doc-ink)]">{savedFix}</p>
          <button type="button" aria-describedby="saved-fix" onClick={addSavedFix} className="mt-2.5 min-h-12 w-full rounded-[10px] border border-[var(--doc-accent)] bg-[var(--doc-surface)] px-4 text-[15px] font-bold text-[var(--doc-accent-strong)] active:bg-[var(--doc-accent-tint)] sm:w-auto">
            + Add to Corrected
          </button>
        </div>
      )}

      {onWriteUp && (
        <div>
          <button
            type="button"
            disabled={writing || busy || !draft.title.trim()}
            onClick={() => void write()}
            className="min-h-12 w-full rounded-[10px] border border-[var(--doc-accent)] px-4 text-[15px] font-bold text-[var(--doc-accent-strong)] disabled:opacity-50 sm:w-auto"
          >
            {writing ? "Writing…" : before ? "Write it up again" : "Write it up"}
          </button>
          <div aria-live="polite">
            {writeError && <p className="mt-1.5 text-[13px] text-[var(--doc-danger)]">{writeError}</p>}
            {before && !writeError && !writing && (
              <p className="mt-1 flex items-center gap-3 text-[13px] text-[var(--doc-muted)]">
                {roof ? `Written by AI for a ${roof.label} roof.` : "Written by AI."} Check it&apos;s true, then Save.
                <button
                  type="button"
                  onClick={() => {
                    edit(before);
                    setBefore(null);
                  }}
                  className="min-h-11 px-1 text-[14px] font-semibold text-[var(--doc-accent-strong)]"
                >
                  Undo
                </button>
              </p>
            )}
          </div>
        </div>
      )}

      <div>
        <div className={LABEL}>Photos</div>
        <Thumbs photos={mine} srcFor={srcFor} onOpen={onOpenPhoto} />
        <div className="mt-2 grid grid-cols-2 gap-2.5">
          {(["before", "after"] as const).map((t) => (
            <button
              key={t}
              type="button"
              disabled={busy || !draft.title.trim()}
              onClick={() => void pick(t)}
              className="min-h-12 rounded-[10px] border border-dashed border-[var(--doc-line)] text-[15px] font-bold text-[var(--doc-accent-strong)] disabled:opacity-50"
            >
              {busy ? "Saving…" : t === "before" ? "+ Before" : "+ After"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-end justify-between gap-3 pt-2">
        {defect ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => (confirmRemove ? void onDelete(defect.id).then(() => { writeUnsaved(unsavedKey, null); onClose(); }) : setConfirmRemove(true))}
            className="min-h-11 text-[14px] font-semibold text-[var(--doc-danger)]"
          >
            {confirmRemove ? "Tap again to remove" : "Remove defect"}
          </button>
        ) : (
          <span />
        )}
        {/* Phone: the same bottom bar as the job page, with any error right above Save. */}
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--doc-line)] bg-[var(--doc-surface)] px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6 lg:static lg:border-0 lg:bg-transparent lg:p-0 lg:text-right">
          {error && <div role="alert" className="mb-2 rounded-lg bg-danger/10 px-3 py-2 text-left text-sm text-danger">{error}</div>}
          <button
            type="submit"
            disabled={busy || writing || !draft.title.trim() || (!!defect && !dirty)}
            className="min-h-12 w-full rounded-[10px] bg-[var(--doc-accent)] px-6 text-[15px] font-bold text-white hover:bg-[var(--doc-accent-hover)] disabled:opacity-50 lg:w-auto lg:min-w-32"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
      <div aria-hidden className="h-20 lg:hidden" />

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length && draft.id) void onAddPhotos(draft.id, tag.current, files);
        }}
      />
    </form>
  );
}

export function Thumbs({ photos, srcFor, onOpen }: { photos: FieldPhoto[]; srcFor: (p: FieldPhoto) => string | undefined; onOpen: (p: FieldPhoto) => void }) {
  if (!photos.length) return null;
  return (
    <div className="mt-2 grid grid-cols-4 gap-1.5">
      {photos.map((p) => (
        <button key={p.id} type="button" onClick={() => onOpen(p)} className="relative aspect-square overflow-hidden rounded-lg bg-[var(--doc-tint)]" aria-label={`Open ${p.photoType} photo`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={srcFor(p)} alt="" className="size-full object-cover" loading="lazy" />
          <TagBadge tag={p.photoType} />
        </button>
      ))}
    </div>
  );
}

export function TagBadge({ tag }: { tag: PhotoTag }) {
  return (
    <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1 py-px text-[10px] font-bold text-white" aria-label={tag === "before" ? "Before" : "After"}>
      {tag === "before" ? "B" : "A"}
    </span>
  );
}
