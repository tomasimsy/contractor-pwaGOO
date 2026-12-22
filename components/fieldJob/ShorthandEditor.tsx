"use client";

/**
 * The field sheet's writing area: a monospace textarea that grows with its
 * text (the page scrolls, never the box) and, from 640px up, a gutter that
 * tags each line MAT / ITEM / SKU / LAB / TRV / PAIR / NOTE / SKIP / ?. Each tag is
 * sized to its line's real height, measured in a hidden mirror with the
 * same width and font, so tags stay aligned when a long line wraps.
 */
import { forwardRef, type ReactNode, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { LineTag } from "@/lib/fieldShorthand";

const MIN_HEIGHT = 120;
const BOTTOM_GAP = 20;
const TEXT = "font-mono text-[14px] leading-[1.6]";
const PAD = "px-4 pb-9 pt-[15px]";

const TAG_TONE: Partial<Record<LineTag, string>> = {
  MAT: "text-[var(--doc-accent-strong)]",
  ITEM: "text-[var(--doc-accent-strong)]",
  SKU: "text-[var(--doc-accent-strong)]",
  LAB: "text-[var(--doc-accent-strong)]",
  TRV: "text-[var(--doc-accent-strong)]",
  PAIR: "text-[var(--doc-label)]",
  NOTE: "text-[var(--doc-hint)]",
  SKIP: "text-[var(--doc-hint)] line-through",
  "?": "text-[var(--doc-danger)]",
};

export interface ShorthandEditorHandle {
  focus: () => void;
  cursor: () => number;
  setCursor: (n: number) => void;
}

export const ShorthandEditor = forwardRef<
  ShorthandEditorHandle,
  { value: string; onChange: (v: string) => void; tags: LineTag[]; readOnly?: boolean; placeholder?: string; footer?: ReactNode }
>(function ShorthandEditor({ value, onChange, tags, readOnly, placeholder, footer }, ref) {
  const area = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<number[]>([]);

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    cursor: () => area.current?.selectionStart ?? value.length,
    setCursor: (n) => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(n, n);
    },
  }));

  useLayoutEffect(() => {
    const el = area.current;
    const mir = mirror.current;
    if (!el || !mir) return;
    const measure = () => {
      el.style.height = "auto";
      el.style.height = `${Math.max(readOnly ? 0 : MIN_HEIGHT, el.scrollHeight + (readOnly ? 0 : BOTTOM_GAP))}px`;
      mir.style.width = `${el.clientWidth + 2}px`;
      setHeights(Array.from(mir.children).map((c) => (c as HTMLElement).offsetHeight));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, readOnly]);

  const lines = value.split(/\r?\n/);

  return (
    <div className="grid grid-cols-1 gap-0 sm:grid-cols-[44px_minmax(0,1fr)] sm:gap-2">
      <div aria-hidden className="hidden select-none flex-col pt-[16px] font-mono text-[10.5px] font-bold sm:flex">
        {tags.map((t, i) => (
          <span key={i} style={{ height: heights[i] ?? 22.4 }} className={`flex items-start justify-end pr-1 pt-[5px] leading-none ${TAG_TONE[t] ?? ""}`}>
            {t}
          </span>
        ))}
      </div>
      {/* The box (border, focus ring) wraps the textarea and the optional footer, so both read as one field. */}
      <div className={`relative overflow-hidden rounded-[10px] border border-[var(--doc-line)] focus-within:border-[var(--doc-accent)] focus-within:ring-[3px] focus-within:ring-[var(--doc-accent-tint)] ${readOnly ? "bg-[var(--doc-tint)]" : "bg-[var(--doc-field)] focus-within:bg-[var(--doc-surface)]"}`}>
        <textarea
          ref={area}
          value={value}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          autoCapitalize="sentences"
          aria-label="Job sheet"
          placeholder={placeholder}
          className={`block w-full resize-none overflow-hidden border border-transparent bg-transparent ${readOnly ? "px-4 py-3" : PAD} ${TEXT} text-[var(--doc-ink)] placeholder:text-[var(--doc-hint)] focus:outline-none`}
          style={{ minHeight: readOnly ? undefined : MIN_HEIGHT }}
        />
        <div ref={mirror} aria-hidden className={`pointer-events-none invisible absolute left-0 top-0 border border-transparent px-4 ${TEXT} whitespace-pre-wrap break-words`}>
          {lines.map((l, i) => (
            <div key={i}>{l || "\u200b"}</div>
          ))}
        </div>
        {footer && <div className="border-t border-dashed border-[var(--doc-line)] px-4 py-2.5">{footer}</div>}
      </div>
    </div>
  );
});
