"use client";

export interface FilterTab<K extends string> {
  key: K;
  label: string;
  /** Left out while it loads, or when it would not describe the list. */
  count?: number;
}

/**
 * The row of filters above the Estimates and Invoices lists. On a phone the
 * count sits over the label, so every filter fits and is finger-sized.
 */
export function FilterTabs<K extends string>({ tabs, value, onChange, label }: {
  tabs: FilterTab<K>[];
  value: K | null;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-card text-[13px] sm:flex-none">
      {tabs.map((t) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(t.key)}
            className={`flex min-h-11 flex-1 flex-col-reverse items-center justify-center whitespace-nowrap px-1 text-[12px] leading-tight sm:min-h-[34px] sm:flex-none sm:flex-row sm:gap-1.5 sm:px-3 sm:text-[13px] ${
              on ? "bg-primary font-semibold text-primary-foreground" : "text-foreground hover:bg-muted"
            }`}
          >
            {t.label}
            {t.count !== undefined && <span className={`tabular-nums ${on ? "opacity-80" : "text-muted-foreground"}`}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
