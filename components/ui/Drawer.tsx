"use client";

/**
 * A panel that slides in from the right, over the page it was opened from.
 *
 *   phone            fills the screen
 *   up to 1280px     a side panel over a dimmed page
 *   1280px and up    a side panel under the top bar; the page beside it stays
 *                    usable, so the page should leave DRAWER_SPACE for it
 *
 * The caller supplies the header (with its own close button), the body and
 * the footer. Escape and a tap on the dimmed page close it.
 */
import { useSyncExternalStore, type ReactNode } from "react";
import { useDialog } from "./useDialog";

/** Room for the drawer beside the page. 1280px and up only. */
export const DRAWER_SPACE = "xl:pr-[472px]";

const BESIDE = "(min-width: 1280px)";

/** True when the screen is wide enough for a panel beside the page. */
export function useBeside(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(BESIDE);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(BESIDE).matches,
    () => false,
  );
}

export function Drawer({
  onClose,
  label,
  header,
  footer,
  children,
}: {
  onClose: () => void;
  /** Read out by screen readers when the drawer opens. */
  label: string;
  header: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const beside = useBeside();
  const panelRef = useDialog(true, onClose, { modal: !beside });

  return (
    <>
      <div aria-hidden="true" onClick={onClose} className="fixed inset-0 z-50 bg-black/50 transition-opacity starting:opacity-0 motion-reduce:transition-none xl:hidden" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal={!beside}
        aria-label={label}
        tabIndex={-1}
        className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-[var(--doc-line)] bg-[var(--doc-surface)] text-[var(--doc-ink)] shadow-xl outline-none transition-[translate,opacity] duration-200 ease-out starting:translate-x-8 starting:opacity-0 motion-reduce:transition-none sm:w-[480px] sm:border-l xl:top-14 xl:z-20 xl:has-[[aria-modal=true]]:z-50"
      >
        <div className="shrink-0 border-b border-[var(--doc-line)] pt-[env(safe-area-inset-top)]">{header}</div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">{children}</div>
        {footer && <div className="shrink-0 border-t border-[var(--doc-line)] pb-[env(safe-area-inset-bottom)]">{footer}</div>}
      </div>
    </>
  );
}
