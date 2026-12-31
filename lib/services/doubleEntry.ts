import type { UUID } from "./types";

/**
 * Spots a cost that looks already recorded: same amount, same job, same person
 * or store, within a few days. Only ever a warning, never a block, because two
 * equal payments can both be real.
 *
 * A record without an estimate matches any estimate on its project: that is how
 * real doubles got in (one copy on the estimate, one on the project).
 */
export interface EntryToCheck {
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  projectId: UUID | null;
  estimateId: UUID | null;
  payeeId?: UUID | null;
  /** Who was paid, or what it was for when no name was given. */
  name?: string | null;
  type?: string | null;
  billNumber?: string | null;
}

/** An earlier record that matches, with what the warning says about it. */
export interface EarlierEntry extends EntryToCheck {
  id: UUID;
  estimateNumber: string | null;
}

/** Under a week, so a weekly payment of the same amount doesn't warn. */
export const DOUBLE_ENTRY_DAYS = 6;

const DAY = 86_400_000;
const day = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
const clean = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
/** Both known, and not the same. */
const differ = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a !== b;

/** First and last date that can still be the same entry. */
export function doubleEntryRange(date: string): { from: string; to: string } {
  const at = (offset: number) => new Date(day(date) + offset * DAY).toISOString().slice(0, 10);
  return { from: at(-DOUBLE_ENTRY_DAYS), to: at(DOUBLE_ENTRY_DAYS) };
}

export function looksLikeSameEntry(a: EntryToCheck, b: EntryToCheck): boolean {
  if (Math.round(a.amount * 100) !== Math.round(b.amount * 100)) return false;
  if (Math.abs(day(a.date) - day(b.date)) > DOUBLE_ENTRY_DAYS * DAY) return false;

  const sameJob = a.estimateId && b.estimateId ? a.estimateId === b.estimateId : a.projectId === b.projectId;
  if (!sameJob) return false;
  if (differ(clean(a.billNumber), clean(b.billNumber))) return false;

  if (a.payeeId && b.payeeId) return a.payeeId === b.payeeId;
  const [nameA, nameB] = [clean(a.name), clean(b.name)];
  if (nameA && nameB) return nameA === nameB;
  // No name on one of them: the kind of cost has to agree.
  return !differ(a.type, b.type);
}
