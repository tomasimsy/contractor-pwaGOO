"use client";

/** A row of plain text tabs with a green line under the open one. Left and
 * right arrows move between them. On a narrow screen the row scrolls sideways
 * rather than wrapping. */
import type { KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export function UnderlineTabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  panelId,
  className,
}: {
  /** Read out by screen readers. */
  label: string;
  tabs: readonly { key: K; label: string; count?: number }[];
  value: K;
  onChange: (key: K) => void;
  /** Id of the panel a tab shows. */
  panelId: (key: K) => string;
  className?: string;
}) {
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (tabs.findIndex((t) => t.key === value) + step + tabs.length) % tabs.length;
    onChange(tabs[next].key);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn("flex gap-4 overflow-x-auto border-b border-[var(--doc-line)] [scrollbar-width:none]", className)}>
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? panelId(t.key) : undefined}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={cn(
              "flex h-11 shrink-0 items-center gap-1 whitespace-nowrap border-b-2 text-[13px] font-medium transition-colors focus-visible:outline-offset-[-2px] xl:h-9",
              active ? "border-primary text-[var(--doc-ink)]" : "border-transparent text-[var(--doc-muted)] hover:text-[var(--doc-ink)]"
            )}
          >
            {t.label}
            {t.count !== undefined && <span className="font-normal tabular-nums text-[var(--doc-muted)]">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
