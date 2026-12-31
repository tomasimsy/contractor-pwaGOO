"use client";

/** A button that opens a short list of actions: under the button on a wide
 * screen, as a sheet from the bottom on a phone. An action that can't be used
 * stays in the list with the reason under it. */
import { useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useDialog } from "./useDialog";
import { buttonClass } from "./Button";
import { cn } from "@/lib/utils";

export interface MenuAction {
  label: string;
  /** One muted line under the label. */
  note?: ReactNode;
  /** A page to open, or an sms: link. Otherwise give onSelect. */
  href?: string;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Draws a line above this action. */
  divider?: boolean;
}

export function ActionMenu({ label, title, actions, className }: { label: string; title: string; actions: MenuAction[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const panelRef = useDialog(open, () => setOpen(false));

  function select(action: MenuAction) {
    // Close first, so focus is back on this button before a dialog opens.
    flushSync(() => setOpen(false));
    action.onSelect?.();
  }

  return (
    <div className="flex sm:relative">
      <button type="button" aria-haspopup="dialog" aria-label={title} aria-expanded={open} onClick={() => setOpen(true)} className={buttonClass("secondary", cn("max-sm:w-full", className))}>
        {label}
        <ChevronDown aria-hidden="true" className="size-3.5 text-[var(--doc-muted)] max-sm:hidden" />
      </button>
      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-50 max-sm:bg-black/50" onClick={() => setOpen(false)} />
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-xl bg-[var(--doc-surface)] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-[var(--doc-ink)] outline-none sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-1.5 sm:w-64 sm:rounded-lg sm:border sm:border-[var(--doc-line)] sm:py-1.5 sm:shadow-lg"
          >
            <div className="flex items-center justify-between pb-1 pl-4 pr-1 sm:hidden">
              <h2 className="text-base font-semibold">{title}</h2>
              <button type="button" onClick={() => setOpen(false)} className="h-11 px-3 text-sm font-medium text-[var(--doc-accent-strong)]">Close</button>
            </div>
            <ul>
              {actions.map((a) => {
                const body = (
                  <>
                    <span className={cn("block text-[15px] font-medium sm:text-[13px]", a.danger && !a.disabled && "text-[var(--doc-danger)]", a.disabled && "text-[var(--doc-muted)]")}>{a.label}</span>
                    {a.note && <span className="block text-xs text-[var(--doc-muted)]">{a.note}</span>}
                  </>
                );
                const row = "flex min-h-11 w-full flex-col justify-center px-4 py-2 text-left sm:px-3 sm:py-1.5 lg:min-h-9";
                const live = "hover:bg-[var(--doc-tint)] focus-visible:bg-[var(--doc-tint)]";
                return (
                  <li key={a.label} className={a.divider ? "mt-1 border-t border-[var(--doc-line)] pt-1" : undefined}>
                    {a.disabled ? (
                      <div role="button" tabIndex={0} aria-disabled="true" className={row}>{body}</div>
                    ) : a.href?.startsWith("sms:") ? (
                      <a href={a.href} onClick={() => setOpen(false)} className={cn(row, live)}>{body}</a>
                    ) : a.href ? (
                      <Link href={a.href} className={cn(row, live)}>{body}</Link>
                    ) : (
                      <button type="button" onClick={() => select(a)} className={cn(row, live)}>{body}</button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
