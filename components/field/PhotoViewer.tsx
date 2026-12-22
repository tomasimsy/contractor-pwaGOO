"use client";

/** Full-screen photo viewer: swipe (or arrow keys) between photos, Close or Esc to leave. */
import { useEffect, useRef } from "react";
import type { EstimatePhoto } from "@/lib/services/estimatePhotoService";
import { photoUrl } from "./useEstimateExtras";

type ViewerPhoto = Pick<EstimatePhoto, "id" | "photoType" | "storagePath">;

export function PhotoViewer({
  photos,
  start,
  onClose,
  srcFor = photoUrl,
}: {
  photos: ViewerPhoto[];
  start: number | null;
  onClose: () => void;
  /** Where each photo loads from. Defaults to the office photo route. */
  srcFor?: (p: ViewerPhoto) => string | undefined;
}) {
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (start === null || !track.current) return;
    track.current.scrollTo({ left: start * track.current.clientWidth, behavior: "instant" as ScrollBehavior });
  }, [start]);

  useEffect(() => {
    if (start === null) return;
    const onKey = (e: KeyboardEvent) => {
      const el = track.current;
      if (e.key === "Escape") onClose();
      if (el && e.key === "ArrowRight") el.scrollBy({ left: el.clientWidth, behavior: "smooth" });
      if (el && e.key === "ArrowLeft") el.scrollBy({ left: -el.clientWidth, behavior: "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [start, onClose]);

  if (start === null) return null;
  return (
    <div className="fixed inset-0 z-[60] bg-[#0d1117]" role="dialog" aria-modal="true" aria-label="Photos">
      <button
        type="button"
        onClick={onClose}
        className="absolute right-3 top-[max(12px,env(safe-area-inset-top))] z-10 min-h-11 rounded-full bg-white/10 px-4 text-sm font-semibold text-white"
      >
        Close
      </button>
      <div ref={track} className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]">
        {photos.map((p, i) => (
          <figure key={p.id} className="relative flex h-full w-full shrink-0 snap-center items-center justify-center p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={srcFor(p)} alt={`${p.photoType === "before" ? "Before" : "After"} photo ${i + 1}`} className="max-h-full max-w-full object-contain" />
            <figcaption className="absolute bottom-[max(20px,env(safe-area-inset-bottom))] left-0 right-0 text-center text-[13px] text-white/70">
              {p.photoType === "before" ? "Before" : "After"} · {i + 1} of {photos.length}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
