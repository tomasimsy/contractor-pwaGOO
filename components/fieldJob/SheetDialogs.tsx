"use client";

/** The field sheet's Rates & Hours dialog. Uses the shared Modal. A labor or travel line
 * typed in Scope wins over these numbers, so those rows show the Scope value, locked. */
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { num, type ParsedSheet, type Rates } from "@/lib/fieldShorthand";

type ScopeKey = Exclude<keyof Rates, "techs">;

const FIELDS: Array<{ key: keyof Rates; label: string; step: string; suffix?: string }> = [
  { key: "techs", label: "Techs on the job", step: "1" },
  { key: "laborRate", label: "Labor rate", step: "0.01", suffix: "$/hr" },
  { key: "laborHours", label: "Labor hours", step: "0.25", suffix: "hrs" },
  { key: "travelRate", label: "Travel rate", step: "0.01", suffix: "$/hr" },
  { key: "travelHours", label: "Travel hours", step: "0.25", suffix: "hrs" },
];

export function RatesDialog({ open, rates, fromScope, onClose, onSave }: { open: boolean; rates: Rates; fromScope: Pick<ParsedSheet, ScopeKey>; onClose: () => void; onSave: (r: Rates) => void }) {
  const [draft, setDraft] = useState<Record<keyof Rates, string>>(() => toText(rates));
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setDraft(toText(rates));
  }, [open, rates]);

  const scopeValue = (key: keyof Rates) => (key === "techs" ? null : fromScope[key]);

  return (
    <Modal open={open} onClose={onClose} title="Rates & hours">
      <form
        className="mx-auto max-w-sm"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            techs: Math.max(1, Math.round(num(draft.techs)) || 1),
            laborRate: num(draft.laborRate),
            laborHours: num(draft.laborHours),
            travelRate: num(draft.travelRate),
            travelHours: num(draft.travelHours),
          });
        }}
      >
        <div className="divide-y divide-[var(--doc-line)] border-y border-[var(--doc-line)]">
          {FIELDS.map((f) => {
            const scope = scopeValue(f.key);
            return (
            <label key={f.key} className="flex min-h-12 items-center justify-between gap-3 py-1.5 text-[14px] text-[var(--doc-label)]">
              <span>
                {f.label}
                {scope !== null && <span className="block text-[12px] text-[var(--doc-muted)]">Set in Scope. Change it there.</span>}
              </span>
              <span className="flex items-center gap-1.5">
                <input
                  inputMode="decimal"
                  value={scope ?? draft[f.key]}
                  readOnly={scope !== null}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  className="h-10 w-24 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-field)] px-2.5 text-right text-[15px] tabular-nums text-[var(--doc-ink)] read-only:border-transparent read-only:bg-transparent read-only:text-[var(--doc-muted)] focus:border-[var(--doc-accent)] focus:outline-none"
                />
                <span className="w-9 text-[12px] text-[var(--doc-muted)]">{f.suffix}</span>
              </span>
            </label>
            );
          })}
        </div>
        <p className="mt-2 text-[12px] text-[var(--doc-muted)]">Labor and travel are per tech: techs × hours × rate.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-4 text-[14px] font-semibold text-[var(--doc-label)]">
            Cancel
          </button>
          <button type="submit" className="min-h-11 rounded-lg bg-[var(--doc-accent)] px-5 text-[14px] font-semibold text-white hover:bg-[var(--doc-accent-hover)]">
            Apply
          </button>
        </div>
      </form>
    </Modal>
  );
}

function toText(r: Rates): Record<keyof Rates, string> {
  return {
    techs: String(r.techs),
    laborRate: String(r.laborRate),
    laborHours: String(r.laborHours),
    travelRate: String(r.travelRate),
    travelHours: String(r.travelHours),
  };
}
