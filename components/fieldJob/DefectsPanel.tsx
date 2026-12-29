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
import { SAVED_WORDING, matchSavedWording, type SavedWording } from "@/lib/fieldShorthand";

const INPUT =
  "w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-field)] px-3 py-2.5 text-[15px] text-[var(--doc-ink)] focus:border-[var(--doc-accent)] focus:outline-none";
/** The box grows with its text, so nobody accepts wording they can't see. */
const GROW = "field-sizing-content min-h-[70px]";
const LABEL = "block text-[12px] font-bold uppercase tracking-[0.07em] text-[var(--doc-muted)]";

export type DefectDraft = { id: string | null; title: string; found: string; corrected: string };

type DefectWording = Pick<DefectDraft, "title" | "found" | "corrected">;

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
  actionLabel,
  srcFor,
  onOpenPhoto,
  onSave,
  onWriteUp,
  onDelete,
  onAddPhotos,
  onClose,
}: {
  /** null = a new defect. */
  defect: FieldDefect | null;
  photos: FieldPhoto[];
  canEdit: boolean;
  busy: boolean;
  actionLabel: string;
  srcFor: (p: FieldPhoto) => string | undefined;
  onOpenPhoto: (p: FieldPhoto) => void;
  /** Resolves with the saved defect's id. */
  onSave: (d: DefectDraft) => Promise<string | null>;
  /** Drafts better wording from what's typed. Missing = not set up. */
  onWriteUp?: (d: DefectDraft) => Promise<DefectWording>;
  onDelete: (id: string) => Promise<void>;
  onAddPhotos: (defectId: string, tag: PhotoTag, files: File[]) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<DefectDraft>({
    id: defect?.id ?? null,
    title: defect?.title ?? "",
    found: defect?.found ?? "",
    corrected: defect?.corrected ?? "",
  });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showSaved, setShowSaved] = useState(false);
  const [written, setWritten] = useState<DefectWording | null>(null);
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tag = useRef<PhotoTag>("before");
  const mine = defect ? photos.filter((p) => p.defectId === defect.id) : [];
  const dirty =
    !defect || draft.title !== defect.title || draft.found !== (defect.found ?? "") || draft.corrected !== (defect.corrected ?? "");

  // Saved wording only ever goes into empty boxes, never over what the agent typed.
  const isService = actionLabel === "Corrected";
  const offers = draft.found.trim() ? [] : showSaved ? SAVED_WORDING : matchSavedWording(draft.title);
  // On a Service job "Corrected" says the work is done, so the agent adds that line with its own tap.
  const savedFix = isService && !draft.corrected.trim() ? SAVED_WORDING.find((w) => w.found === draft.found.trim())?.corrected : undefined;

  function applySaved(w: SavedWording) {
    setShowSaved(false);
    setDraft((d) => ({ ...d, title: w.title, found: w.found, corrected: isService || d.corrected.trim() ? d.corrected : w.recommended }));
  }

  async function write() {
    if (!onWriteUp) return;
    setWriting(true);
    setWriteError(null);
    try {
      setWritten(await onWriteUp(draft));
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
      id = await onSave(draft);
      if (!id) return;
      setDraft((d) => ({ ...d, id }));
    }
    tag.current = t;
    fileRef.current?.click();
  }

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
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.title.trim()) return;
        void onSave(draft).then((id) => id && onClose());
      }}
    >
      <label className={LABEL}>
        Defect
        <input
          autoFocus={!defect}
          className={`${INPUT} mt-1 font-semibold normal-case tracking-normal`}
          placeholder="e.g. Lifted shingles at ridge"
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      {!draft.found.trim() && (
        <div className="-mt-3">
          {offers.length > 0 && (
            <ul aria-label="Saved wording" className="border-b border-[var(--doc-line)]">
              {offers.map((w) => (
                <li key={w.title} className="border-t border-[var(--doc-line)] first:border-t-0">
                  <button type="button" onClick={() => applySaved(w)} className="block min-h-12 w-full px-1 py-2 text-left hover:bg-[var(--doc-tint)]">
                    <span className="block text-[14.5px] font-semibold text-[var(--doc-ink)]">{w.title}</span>
                    <span className="line-clamp-2 text-[13px] leading-snug text-[var(--doc-muted)]">{w.found}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" aria-expanded={showSaved} onClick={() => setShowSaved((v) => !v)} className="min-h-11 text-[14px] font-semibold text-[var(--doc-accent-strong)]">
            {showSaved ? "Hide saved wording" : offers.length ? "All saved wording" : "Use saved wording"}
          </button>
        </div>
      )}
      <label className={LABEL}>
        Found
        <textarea rows={2} className={`${INPUT} ${GROW} mt-1 normal-case tracking-normal`} value={draft.found} onChange={(e) => setDraft({ ...draft, found: e.target.value })} />
      </label>
      <label className={LABEL}>
        {actionLabel}
        <textarea
          rows={2}
          className={`${INPUT} ${GROW} mt-1 normal-case tracking-normal`}
          placeholder={actionLabel === "Corrected" ? "Leave empty if not fixed yet" : "What should be done"}
          value={draft.corrected}
          onChange={(e) => setDraft({ ...draft, corrected: e.target.value })}
        />
      </label>
      {savedFix && (
        <button type="button" onClick={() => setDraft((d) => ({ ...d, corrected: savedFix }))} className="-mt-3 block min-h-11 w-full py-1.5 text-left text-[13px] leading-snug text-[var(--doc-muted)]">
          <b className="font-semibold text-[var(--doc-accent-strong)]">Repair done? Tap to add:</b> {savedFix}
        </button>
      )}

      {onWriteUp && !written && (
        <div className="-mt-2">
          <button type="button" disabled={writing || !draft.title.trim()} onClick={() => void write()} className="min-h-11 text-[14px] font-semibold text-[var(--doc-accent-strong)] disabled:opacity-50">
            {writing ? "Writing…" : "Write it up"}
          </button>
          {writeError && <p role="alert" className="text-[13px] text-[var(--doc-danger)]">{writeError}</p>}
        </div>
      )}
      {written && (
        <section aria-label="Draft wording" className="border-l-[3px] border-[var(--doc-accent)] pl-3">
          <div className={LABEL}>Draft. Check it&apos;s true</div>
          <p className="mt-1 text-[15px] font-semibold">{written.title}</p>
          <p className="mt-1 whitespace-pre-wrap text-[14.5px] leading-[1.45]">{written.found}</p>
          {written.corrected && (
            <p className="mt-1.5 whitespace-pre-wrap text-[14.5px] leading-[1.45]">
              <b className="font-semibold">{actionLabel}:</b> {written.corrected}
            </p>
          )}
          <div className="mt-1 flex gap-5">
            <button
              type="button"
              onClick={() => {
                setDraft((d) => ({ ...d, ...written }));
                setWritten(null);
              }}
              className="min-h-11 text-[14px] font-bold text-[var(--doc-accent-strong)]"
            >
              Use this
            </button>
            <button type="button" onClick={() => setWritten(null)} className="min-h-11 text-[14px] font-semibold text-[var(--doc-label)]">
              Keep mine
            </button>
          </div>
        </section>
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

      <div className="flex items-center justify-between gap-3 pt-2">
        {defect ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => (confirmRemove ? void onDelete(defect.id).then(onClose) : setConfirmRemove(true))}
            className="min-h-11 text-[14px] font-semibold text-[var(--doc-danger)]"
          >
            {confirmRemove ? "Tap again to remove" : "Remove defect"}
          </button>
        ) : (
          <span />
        )}
        <button
          type="submit"
          disabled={busy || !draft.title.trim() || (!!defect && !dirty)}
          className="min-h-12 min-w-32 rounded-[10px] bg-[var(--doc-accent)] px-6 text-[15px] font-bold text-white hover:bg-[var(--doc-accent-hover)] disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>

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
