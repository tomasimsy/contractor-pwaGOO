"use client";

/**
 * Inspection fine print: one paragraph the office writes once. It prints on
 * every Inspection report and shows at the bottom of an Inspection job page.
 * Stored on company_settings.inspection_disclaimer; saves on its own so the
 * rest of the settings form is untouched if the column isn't there yet.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { DEFAULT_INSPECTION_DISCLAIMER } from "@/lib/fieldTicket";


export function InspectionDisclaimerSection({ companyId }: { companyId: string | null }) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "missing">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    supabase.from("company_settings").select("inspection_disclaimer").eq("company_id", companyId).maybeSingle()
      .then(({ data, error: e }) => {
        if (cancelled) return;
        if (e) { setState("missing"); return; }
        const v = ((data as { inspection_disclaimer?: string | null } | null)?.inspection_disclaimer ?? "") || "";
        setText(v);
        setSaved(v);
      });
    return () => { cancelled = true; };
  }, [companyId]);

  async function save() {
    if (!companyId) return;
    setState("saving");
    setError(null);
    const value = text.trim() || null;
    const { error: e } = await supabase.from("company_settings").update({ inspection_disclaimer: value }).eq("company_id", companyId);
    if (e) { setError(e.message); setState("idle"); return; }
    setSaved(text);
    setState("saved");
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <h2 className="mb-1 text-sm font-semibold text-foreground">Inspection fine print</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        One paragraph printed on every Inspection report. Leave empty to use the default shown.
      </p>
      {state === "missing" ? (
        <p className="text-xs text-muted-foreground">Available after the latest database update runs.</p>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setState("idle"); }}
            rows={3}
            placeholder={DEFAULT_INSPECTION_DISCLAIMER}
            className="w-full rounded-lg border border-input bg-background px-2.5 py-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={save}
              disabled={state === "saving" || text === saved}
              className="h-8 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              {state === "saving" ? "Saving…" : "Save fine print"}
            </button>
            {state === "saved" && <span className="text-xs text-muted-foreground">Saved</span>}
            {error && <span role="alert" className="text-xs text-danger">{error}</span>}
          </div>
        </>
      )}
    </section>
  );
}
