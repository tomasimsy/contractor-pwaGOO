"use client";

import { useEffect, useRef } from "react";

/** Open dialogs, newest last. Only the newest one reacts to Escape and Tab,
 * so a confirm opened from inside a form does not close the form too. */
const stack: symbol[] = [];

/* The element focused before the current one. An `autoFocus` field takes focus
 * before effects run, so by then the button that opened the dialog is only
 * known from here. */
let current: EventTarget | null = null;
let previous: EventTarget | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("focusin", (e) => {
    previous = current;
    current = e.target;
  });
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keyboard behaviour for a pop-up: focus moves in when it opens, Tab stays
 * inside, Escape closes it, and focus returns to the opener afterwards. Put the
 * ref on the panel together with role="dialog", aria-modal and tabIndex={-1}.
 *
 * `modal: false` is for a panel beside a page that stays usable: Tab may leave
 * it. Escape and returning focus work the same. */
export function useDialog(open: boolean, onClose: () => void, { modal = true }: { modal?: boolean } = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const trap = useRef(modal);
  useEffect(() => {
    close.current = onClose;
    trap.current = modal;
  });

  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const id = Symbol();
    stack.push(id);
    const inside = panel.contains(document.activeElement);
    const opener = inside ? previous : document.activeElement;
    if (!inside) panel.focus({ preventScroll: true });

    function onKeyDown(e: KeyboardEvent) {
      if (stack[stack.length - 1] !== id || !panel) return;
      if (e.key === "Escape") {
        close.current();
        return;
      }
      if (e.key !== "Tab" || !trap.current) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? at <= 0 : at === -1 || at === items.length - 1) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0].focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      stack.splice(stack.indexOf(id), 1);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  return ref;
}
