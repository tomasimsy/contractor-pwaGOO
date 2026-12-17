"use client";

/**
 * The read-only extras the OSR Estimates estimate page shows beside the
 * estimate itself: roof areas (their written fields), estimate photos,
 * staff notes and sent emails. Each comes from the same source the main
 * app's estimate page reads, and each is additive: if one fails to load,
 * the rest of the page still shows.
 */
import { useEffect, useState } from "react";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import { listEstimateNotes, type EstimateNote } from "@/lib/notes/estimateNotes";
import { listEmailsForEstimate, type EstimateEmailRecord } from "@/lib/email/emailTracking";
import type { RoofingArea } from "@/lib/services/roofingAreaService";
import type { EstimatePhoto } from "@/lib/services/estimatePhotoService";
import type { Estimate } from "@/lib/services/estimateService";

export interface EstimateExtras {
  areas: RoofingArea[];
  photos: EstimatePhoto[];
  notes: EstimateNote[];
  emails: EstimateEmailRecord[];
}

export function useEstimateExtras(estimate: Pick<Estimate, "id" | "estimateType"> | null | undefined) {
  const { roofingAreaService, estimatePhotoService } = useServices();
  const { user, profile } = useAuth();
  const [extras, setExtras] = useState<EstimateExtras | null>(null);
  const id = estimate?.id;
  const type = estimate?.estimateType;

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const known: Record<string, string> = {};
    if (user?.id) known[user.id] = profile?.fullName || user.email || "";
    Promise.all([
      type === "roofing" ? roofingAreaService.listForEstimate(id, false).catch(() => [] as RoofingArea[]) : Promise.resolve([] as RoofingArea[]),
      estimatePhotoService.getForEstimate(id).catch(() => ({ before: [] as EstimatePhoto[], after: [] as EstimatePhoto[] })),
      listEstimateNotes(supabase, id, known).catch(() => [] as EstimateNote[]),
      listEmailsForEstimate(supabase, id).catch(() => [] as EstimateEmailRecord[]),
    ]).then(([areas, photos, notes, emails]) => {
      if (cancelled) return;
      setExtras({
        areas: [...areas].sort((a, b) => a.sequenceNumber - b.sequenceNumber),
        photos: [...photos.before, ...photos.after].sort((a, b) =>
          a.photoType === b.photoType ? a.displayOrder - b.displayOrder : a.photoType === "before" ? -1 : 1
        ),
        notes: [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        emails: [...emails].sort((a, b) => b.sentAt.localeCompare(a.sentAt)),
      });
    });
    return () => { cancelled = true; };
  }, [id, type, roofingAreaService, estimatePhotoService, user?.id, user?.email, profile?.fullName]);

  return extras;
}

/** Same download route the main app's photo editor uses for its thumbnails. */
export const photoUrl = (p: Pick<EstimatePhoto, "storagePath">) => `/api/estimate-photos/download?path=${encodeURIComponent(p.storagePath)}`;
