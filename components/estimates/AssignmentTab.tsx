"use client";

/**
 * Body of one assignment tab: the controls (picker, optional amount, Assign),
 * the add-new link, and the table of assigned rows. The tab row and the
 * "Clear tab" button live in SubAgentTabsPanel, so every tab looks the same.
 */
import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { FIELD, LABEL, PRIMARY_BTN, REMOVE_BTN, TABLE, TABLE_HEAD, TABLE_ROW, TAG_PILL, EMPTY } from "@/components/estimates/cardTheme";

/** Same field style as the card's other controls; kept under its old name for the panels. */
export { FIELD as FIELD_CLASS } from "@/components/estimates/cardTheme";

/** What the card header needs from each tab. */
export interface AssignmentSummary {
  /** Everyone assigned on this tab. */
  count: number;
  /** Assigned and removable (not locked by payments or hours). */
  clearable: number;
}

/** Each tab runs its own bulk clear, which the card's "Clear tab" button calls. */
export interface ClearableRef {
  clearAll: () => Promise<void>;
}

export interface AssignmentRowData {
  id: string;
  title: string;
  /** One muted line under the name. */
  meta?: string | null;
  /** The main figure, with its unit, e.g. "$850.00 owed". */
  value?: string | null;
  /** Tag pill next to the name, e.g. "Final" or "Has hours". */
  badge?: string | null;
  /** Remove button. Omit to hide it. */
  onRemove?: () => void;
  /** Already paid or has hours: shows a lock instead of remove. */
  locked?: boolean;
  /** Breakdown shown under the row when the chevron is open. */
  details?: ReactNode;
}

export interface AssignmentTabProps {
  loading?: boolean;
  error?: string | null;
  /** Label above the picker, e.g. "Subcontractor". */
  pickerLabel: string;
  /** The picker control for this tab. */
  picker: ReactNode;
  /** Optional number field next to the picker. Omit it and the picker takes the space. */
  amount?: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
  };
  canAssign: boolean;
  assigning?: boolean;
  onAssign: () => void;
  emptyText: string;
  /** Optional inline form for creating a new person, opened by the link under the form. */
  addNewLabel?: string;
  addNewForm?: (close: () => void) => ReactNode;
  rows: AssignmentRowData[];
}

export function AssignmentTab({
  loading = false,
  error,
  pickerLabel,
  picker,
  amount,
  canAssign,
  assigning = false,
  onAssign,
  emptyText,
  addNewLabel,
  addNewForm,
  rows,
}: AssignmentTabProps) {
  const [showNew, setShowNew] = useState(false);
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-3">
      {error && (
        <div role="alert" className="rounded-md border border-[var(--doc-danger)]/30 bg-[var(--doc-danger-tint)] px-3 py-2 text-sm text-[var(--doc-danger)]">
          {error}
        </div>
      )}

      {/* One row: picker, related field and Assign. The add-new link sits on the picker's label line. */}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-[var(--doc-muted)]">{pickerLabel}</span>
            {addNewForm && addNewLabel && !showNew && (
              <button
                type="button"
                onClick={() => setShowNew(true)}
                className="-my-3 shrink-0 whitespace-nowrap py-3 text-xs font-medium lg:my-0 lg:py-0 text-[var(--doc-accent-strong)] underline-offset-2 hover:text-[var(--doc-accent-strong)] hover:underline"
              >
                + {addNewLabel}
              </button>
            )}
          </div>
          {picker}
        </div>
        {amount && (
          <div className="w-24 shrink-0 sm:w-32">
            <label className="block">
              <span className={`${LABEL} truncate`}>{amount.label}</span>
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={amount.value}
                onChange={(e) => amount.onChange(e.target.value)}
                placeholder={amount.placeholder ?? "0.00"}
                className={`${FIELD} tabular-nums`}
              />
            </label>
          </div>
        )}
        <button type="button" onClick={onAssign} disabled={!canAssign || assigning} className={PRIMARY_BTN}>
          {assigning ? "Saving…" : "Assign"}
        </button>
      </div>

      {addNewForm && showNew && <div>{addNewForm(() => setShowNew(false))}</div>}

      {/* Table: one box, one header row, one row layout on every tab. */}
      {loading ? (
        <p className="py-4 text-center text-sm text-[var(--doc-muted)]">Loading…</p>
      ) : rows.length === 0 ? (
        <div className={EMPTY}>{emptyText}</div>
      ) : (
        <div className={TABLE}>
          <div className={TABLE_HEAD}>
            <span>Assigned</span>
            <span>Action</span>
          </div>
          <ul className="max-h-80 divide-y divide-[var(--doc-line)] overflow-y-auto">
            {rows.map((row) => {
              const open = !!openDetails[row.id];
              return (
                <li key={row.id} className={TABLE_ROW}>
                  <div className="flex items-center gap-2">
                    {/* The chevron slot is always reserved, so titles line up whether or not a row has details. */}
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      {row.details && (
                        <button
                          type="button"
                          aria-label={open ? "Hide details" : "Show details"}
                          aria-expanded={open}
                          onClick={() => setOpenDetails((d) => ({ ...d, [row.id]: !open }))}
                          className="-m-3 rounded p-3 lg:m-0 lg:p-0.5 text-[var(--doc-muted)] hover:bg-[var(--doc-tint)] hover:text-[var(--doc-accent-strong)]"
                        >
                          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        </button>
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        {row.badge && <span className={TAG_PILL}>{row.badge}</span>}
                        <span className="truncate text-sm font-medium text-[var(--doc-ink)]">{row.title}</span>
                      </div>
                      {row.meta && <div className="truncate text-xs text-[var(--doc-muted)]">{row.meta}</div>}
                    </div>
                    {row.value && (
                      <div className="shrink-0 text-right text-sm font-semibold tabular-nums text-[var(--doc-ink)]">{row.value}</div>
                    )}
                    <span className="flex shrink-0 justify-end">
                      {row.locked ? (
                        <span className="flex items-center gap-1 text-xs font-medium text-[var(--doc-muted)]" title="Locked">
                          <Lock className="size-3.5" /> Locked
                        </span>
                      ) : row.onRemove ? (
                        <button type="button" onClick={row.onRemove} aria-label={`Remove ${row.title}`} className={REMOVE_BTN}>
                          Remove
                        </button>
                      ) : null}
                    </span>
                  </div>
                  {open && row.details && (
                    <div className="mt-2 border-t border-[var(--doc-line)] pt-2 pl-7 text-xs text-[var(--doc-ink)]">{row.details}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
