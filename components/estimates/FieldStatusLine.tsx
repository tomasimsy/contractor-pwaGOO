"use client";

/**
 * "In the field" line on the estimate page: the latest status the field
 * tapped on this job (On the way, Started, Done), who and when. Notes,
 * photos and expenses from the field already show in their own sections.
 * Renders nothing until the field has tapped a status.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { FIELD_STATUS_LABEL } from "@/lib/fieldJob";
import { latestTapsForEstimate, type FieldStatusTap } from "@/lib/fieldStatusReads";

function stamp(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toLocaleDateString("en-CA") === new Date().toLocaleDateString("en-CA");
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return sameDay ? `${time} today` : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

export function FieldStatusLine({ estimateId }: { estimateId: string }) {
  const [tap, setTap] = useState<FieldStatusTap | null>(null);
  const [who, setWho] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [latest] = await latestTapsForEstimate(supabase, estimateId, 1);
      if (cancelled) return;
      setTap(latest ?? null);
      if (latest?.createdBy) {
        const { data } = await supabase.from("profiles").select("full_name").eq("id", latest.createdBy).maybeSingle();
        if (!cancelled) setWho((data?.full_name as string | null)?.trim() || null);
      }
    })();
    return () => { cancelled = true; };
  }, [estimateId]);

  if (!tap) return null;
  return (
    <div className="mb-2 flex items-baseline gap-2 rounded-[10px] border border-[#c5e3d3] bg-[#f6fbf8] px-3 py-2 text-[13px] text-[#0f1f18]">
      <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.06em] text-[#4b6358]">In the field</span>
      <span className="min-w-0 truncate">
        <b className="font-semibold">{FIELD_STATUS_LABEL[tap.status]}</b> {stamp(tap.createdAt)}
        {who ? ` by ${who}` : ""}
      </span>
    </div>
  );
}
