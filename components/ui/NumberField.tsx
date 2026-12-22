"use client";

import { useState, type InputHTMLAttributes } from "react";

/** Number input that reads as empty at zero, so typing 85 never shows "085".
 * Keeps the raw text while typing, so "0.5" and clearing the box both work. */
export function NumberField({
  value,
  onValueChange,
  onBlur,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onValueChange: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      step="any"
      placeholder="0"
      {...props}
      value={text ?? (value === 0 ? "" : String(value))}
      onChange={(e) => {
        setText(e.target.value);
        onValueChange(parseFloat(e.target.value) || 0);
      }}
      onBlur={(e) => {
        setText(null);
        onBlur?.(e);
      }}
    />
  );
}
