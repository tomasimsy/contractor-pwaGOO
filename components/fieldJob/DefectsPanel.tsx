"use client";

/**
 * Defects on the field job page: title, what was found, what was corrected,
 * and its photos. Field agents add and edit; crew read. No dollars here.
 * Every photo gets a Before or After tag picked by the person adding it.
 */
import { useRef, useState } from "react";
import type { FieldDefect, FieldPhoto, PhotoTag } from "@/lib/fieldJob";

const INPUT =
  "w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-field)] px-2.5 py-2 text-[15px] text-[var(--doc-ink)] focus:border-[var(--doc-accent)] focus:outline-none";
const LINK = "min-h-9 text-[13px] font-semibold text-[var(--doc-accent-strong)]";

type Draft = { id: string | null; title: string; found: string; corrected: string };

export function DefectsPanel({
  defects,
  photos,
  canEdit,
  busy,
  srcFor,
  onOpenPhoto,
  onSave,
  onDelete,
  onAddPhotos,
  actionLabel = "Corrected",
}: {
  defects: FieldDefect[];
  photos: FieldPhoto[];
  canEdit: boolean;
  busy: boolean;
  srcFor: (p: FieldPhoto) => string;
  onOpenPhoto: (p: FieldPhoto) => void;
  onSave: (d: Draft) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onAddPhotos: (defectId: string, tag: PhotoTag, files: File[]) => Promise<void>;
  /** "Corrected" on Service, "Recommended repair" on Field bid / Inspection. */
  actionLabel?: string;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pending = useRef<{ defectId: string; tag: PhotoTag } | null>(null);

  function pick(defectId: string, tag: PhotoTag) {
    pending.current = { defectId, tag };
    fileRef.current?.click();
  }

  const form = draft && (
    <form
      className="space-y-2 border-b border-[var(--doc-line)] pb-3"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(draft).then(() => setDraft(null));
      }}
    >
      <input autoFocus className={INPUT} placeholder="Title, e.g. Lifted shingles at ridge" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      <label className="block text-[12px] font-semibold uppercase tracking-wide text-[var(--doc-muted)]">
        Found
        <textarea rows={2} className={`${INPUT} mt-1 normal-case tracking-normal`} value={draft.found} onChange={(e) => setDraft({ ...draft, found: e.target.value })} />
      </label>
      <label className="block text-[12px] font-semibold uppercase tracking-wide text-[var(--doc-muted)]">
        {actionLabel}
        <textarea rows={2} className={`${INPUT} mt-1 normal-case tracking-normal`} placeholder={actionLabel === "Corrected" ? "Leave empty if not fixed yet" : "What should be done"} value={draft.corrected} onChange={(e) => setDraft({ ...draft, corrected: e.target.value })} />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setDraft(null)} className="min-h-11 rounded-lg px-4 text-[14px] font-semibold text-[var(--doc-label)]">
          Cancel
        </button>
        <button type="submit" disabled={busy || !draft.title.trim()} className="min-h-11 rounded-lg bg-[var(--doc-accent)] px-5 text-[14px] font-semibold text-white hover:bg-[var(--doc-accent-hover)] disabled:opacity-50">
          {busy ? "Saving…" : "Save defect"}
        </button>
      </div>
    </form>
  );

  return (
    <div role="tabpanel">
      {draft && !draft.id && form}
      {defects.length === 0 && !draft && <p className="py-2 text-[13px] text-[var(--doc-muted)]">{canEdit ? "No defects yet." : "The field agent hasn't logged any defects."}</p>}
      <ol className="divide-y divide-[var(--doc-line)]">
        {defects.map((d, i) =>
          draft?.id === d.id ? (
            <li key={d.id} className="py-3">{form}</li>
          ) : (
            <li key={d.id} className="py-3">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[14.5px] font-semibold text-[var(--doc-ink)]">
                  <span className="mr-1.5 tabular-nums text-[var(--doc-muted)]">{i + 1}.</span>
                  {d.title}
                </h3>
                {!d.corrected && actionLabel === "Corrected" && <span className="shrink-0 text-[11.5px] font-semibold uppercase tracking-wide text-[var(--doc-notice-text)]">Not fixed</span>}
              </div>
              <dl className="mt-1 grid grid-cols-[76px_1fr] gap-x-2 gap-y-0.5 text-[13.5px] leading-snug">
                <dt className="text-[var(--doc-muted)]">Found</dt>
                <dd className="whitespace-pre-wrap text-[var(--doc-ink)]">{d.found || "—"}</dd>
                <dt className="text-[var(--doc-muted)]">{actionLabel}</dt>
                <dd className="whitespace-pre-wrap text-[var(--doc-ink)]">{d.corrected || "—"}</dd>
              </dl>
              <PhotoStrip photos={photos.filter((p) => p.defectId === d.id)} srcFor={srcFor} onOpen={onOpenPhoto} />
              {canEdit && (
                <div className="mt-1 flex flex-wrap gap-x-4">
                  <button type="button" disabled={busy} className={LINK} onClick={() => pick(d.id, "before")}>+ Before photo</button>
                  <button type="button" disabled={busy} className={LINK} onClick={() => pick(d.id, "after")}>+ After photo</button>
                  <button type="button" className={LINK} onClick={() => setDraft({ id: d.id, title: d.title, found: d.found ?? "", corrected: d.corrected ?? "" })}>Edit</button>
                  <button type="button" className="min-h-9 text-[13px] font-semibold text-danger" onClick={() => void onDelete(d.id)}>Remove</button>
                </div>
              )}
            </li>
          )
        )}
      </ol>
      {canEdit && !draft && (
        <button type="button" onClick={() => setDraft({ id: null, title: "", found: "", corrected: "" })} className="mt-1 min-h-11 w-full rounded-lg border border-dashed border-[var(--doc-line)] text-[14px] font-semibold text-[var(--doc-accent-strong)]">
          + Add defect
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          const p = pending.current;
          if (files.length && p) void onAddPhotos(p.defectId, p.tag, files);
        }}
      />
    </div>
  );
}

function PhotoStrip({ photos, srcFor, onOpen }: { photos: FieldPhoto[]; srcFor: (p: FieldPhoto) => string; onOpen: (p: FieldPhoto) => void }) {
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
    <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-white">
      {tag === "before" ? "Before" : "After"}
    </span>
  );
}
