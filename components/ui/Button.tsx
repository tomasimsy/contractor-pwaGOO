/**
 * Shared button for the app. Four variants, one size, taken from the
 * estimate design: small outlined buttons, a dark primary for the main
 * edit action, a tinted teal for "complete", and a red outline for delete.
 *
 * Use `buttonClass()` on a <Link> or <span> that needs the same look.
 */
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "success" | "teal" | "danger";

const BASE =
  "inline-flex h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border border-[var(--doc-ink)] bg-[var(--doc-ink)] font-semibold text-[var(--doc-surface)] hover:bg-[var(--doc-ink)]/85",
  secondary: "border border-[var(--doc-line)] bg-[var(--doc-surface)] text-[var(--doc-ink)] hover:bg-[var(--doc-tint)]",
  success: "border border-[var(--doc-accent)] bg-[var(--doc-accent-tint)] font-semibold text-[var(--doc-accent-strong)] hover:bg-[var(--doc-accent-tint)]",
  // Solid teal for the main "complete / sign" action (was DOC_BUTTON_TEAL).
  teal: "border border-[var(--doc-accent)] bg-[var(--doc-accent)] font-semibold text-white hover:bg-[var(--doc-accent-hover)]",
  danger: "border border-[var(--doc-danger)]/40 bg-[var(--doc-surface)] text-[var(--doc-danger)] hover:bg-[var(--doc-danger-tint)]",
};

/** Class string for a button look on a non-button element (e.g. a Link). */
export function buttonClass(variant: ButtonVariant = "secondary", className?: string) {
  return cn(BASE, VARIANTS[variant], className);
}

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }>(
  function Button({ variant = "secondary", className, type = "button", ...props }, ref) {
    return <button ref={ref} type={type} className={buttonClass(variant, className)} {...props} />;
  },
);
