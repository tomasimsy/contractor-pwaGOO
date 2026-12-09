"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Touch rescheduling for the calendar. HTML5 drag and drop (used for mouse)
 * never fires on touch screens, so a finger gets its own path:
 *
 *  - Press and hold a job or appointment chip (LONG_PRESS_MS) to pick it up.
 *    Holding still is what separates a drag from a scroll or a tap.
 *  - While held, the day cell under the finger is highlighted (data-day).
 *  - Lifting the finger drops the chip on that day through the same
 *    reschedule handlers the mouse path uses.
 *
 * The click that follows a drag is swallowed, so a drop never also opens
 * the chip. Mouse and pen pointers are ignored here and keep HTML5 drag.
 */

export type DragKind = "job" | "appointment";

const LONG_PRESS_MS = 280;
/** Movement before the press activates that means the user is scrolling. */
const MOVE_TOLERANCE_PX = 10;
/** Window after a drop in which the click that follows is ignored. */
const DROP_CLICK_GUARD_MS = 400;

type Gesture = {
  kind: DragKind;
  id: string;
  startX: number;
  startY: number;
  active: boolean;
  over: string | null;
  timer: number | undefined;
};

export type TouchDragControls = {
  /** The day cell currently under the held chip, for highlighting. */
  overDay: string | null;
  /** Pointer handlers for one chip. */
  bind: (kind: DragKind, id: string) => { onPointerDown: (e: React.PointerEvent) => void };
  /** Spread on the element that contains every bound chip and day cell. */
  containerProps: {
    onContextMenu: (e: React.MouseEvent) => void;
    onClickCapture: (e: React.MouseEvent) => void;
  };
};

export function useTouchDrag(onDrop: (kind: DragKind, id: string, day: string) => void): TouchDragControls {
  const [overDay, setOverDay] = useState<string | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const droppedAtRef = useRef(0);
  const dropRef = useRef(onDrop);
  useEffect(() => {
    dropRef.current = onDrop;
  }, [onDrop]);

  const bind = useCallback((kind: DragKind, id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" || gestureRef.current) return;

      const gesture: Gesture = {
        kind,
        id,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        over: null,
        timer: undefined,
      };
      gestureRef.current = gesture;

      const detach = () => {
        window.clearTimeout(gesture.timer);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("touchmove", onTouchMove);
        gestureRef.current = null;
        setOverDay(null);
      };

      const finish = (commit: boolean) => {
        const wasActive = gesture.active;
        detach();
        if (!wasActive) return;
        droppedAtRef.current = Date.now();
        if (commit && gesture.over) dropRef.current(gesture.kind, gesture.id, gesture.over);
      };

      const onMove = (ev: PointerEvent) => {
        if (!gesture.active) {
          const moved = Math.hypot(ev.clientX - gesture.startX, ev.clientY - gesture.startY);
          if (moved > MOVE_TOLERANCE_PX) finish(false);
          return;
        }
        const cell = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-day]");
        const day = cell?.dataset.day ?? null;
        gesture.over = day;
        setOverDay(day);
      };
      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      // Once a chip is held, the page must not scroll under the finger.
      const onTouchMove = (ev: TouchEvent) => {
        if (gesture.active) ev.preventDefault();
      };

      gesture.timer = window.setTimeout(() => {
        gesture.active = true;
        gesture.timer = undefined;
        if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(12);
      }, LONG_PRESS_MS);

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("touchmove", onTouchMove, { passive: false });
    },
  }), []);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    // A long press on touch opens the context menu; suppress it mid-drag.
    if (gestureRef.current?.active) e.preventDefault();
  }, []);

  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (Date.now() - droppedAtRef.current < DROP_CLICK_GUARD_MS) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  return { overDay, bind, containerProps: { onContextMenu, onClickCapture } };
}
