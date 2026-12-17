/**
 * Pure helpers for the field Today screen (app/(app)/today). Dates are
 * local YYYY-MM-DD strings, the same shape my_field_jobs returns.
 */

export interface FieldItem {
  kind: "job" | "event";
  id: string;
  estimateId: string | null;
  projectId: string | null;
  title: string;
  projectName: string | null;
  clientName: string | null;
  address: string | null;
  startDate: string;
  endDate: string | null;
  startsAt: string | null;
  endsAt: string | null;
  allDay: boolean;
  details: string | null;
  crew: string[];
  completed: boolean;
  /** Who put the signed-in person on it. Null until the field_assigned_by migration runs. */
  assignedBy?: string | null;
}

/** Row shape of public.my_field_jobs. */
export interface FieldItemRow {
  kind: string;
  id: string;
  estimate_id: string | null;
  project_id: string | null;
  title: string | null;
  project_name: string | null;
  client_name: string | null;
  address: string | null;
  start_date: string;
  end_date: string | null;
  starts_at: string | null;
  ends_at: string | null;
  all_day: boolean | null;
  details: string | null;
  crew: string[] | null;
  completed: boolean | null;
  assigned_by?: string | null;
}

export function rowToFieldItem(r: FieldItemRow): FieldItem {
  return {
    kind: r.kind === "event" ? "event" : "job",
    id: r.id,
    estimateId: r.estimate_id,
    projectId: r.project_id,
    title: r.title?.trim() || r.project_name || "Job",
    projectName: r.project_name,
    clientName: r.client_name,
    address: r.address,
    startDate: r.start_date,
    endDate: r.end_date,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    allDay: !!r.all_day,
    details: r.details,
    crew: r.crew ?? [],
    completed: !!r.completed,
    assignedBy: r.assigned_by?.trim() || null,
  };
}

function parse(d: string): Date {
  return new Date(`${d}T00:00:00`);
}

export function toLocalDate(d: Date): string {
  return d.toLocaleDateString("en-CA");
}

export function addDays(day: string, n: number): string {
  const d = parse(day);
  d.setDate(d.getDate() + n);
  return toLocalDate(d);
}

/** Monday-to-Sunday week containing `day`. */
export function weekOf(day: string): string[] {
  const d = parse(day);
  const offset = (d.getDay() + 6) % 7; // Monday = 0
  const monday = addDays(day, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Whether the item is on `day` (an item with no end is a one-day item). */
export function isOnDay(item: Pick<FieldItem, "startDate" | "endDate">, day: string): boolean {
  const end = item.endDate && item.endDate >= item.startDate ? item.endDate : item.startDate;
  return item.startDate <= day && day <= end;
}

/** "Day 2 of 3" for a multi-day job, null for a one-day item. */
export function dayOfLabel(item: Pick<FieldItem, "startDate" | "endDate">, day: string): string | null {
  if (!item.endDate || item.endDate <= item.startDate) return null;
  const span = Math.round((parse(item.endDate).getTime() - parse(item.startDate).getTime()) / 86400000) + 1;
  const n = Math.round((parse(day).getTime() - parse(item.startDate).getTime()) / 86400000) + 1;
  return `Day ${n} of ${span}`;
}

/** Who else goes: the crew minus me, shortened to "with Ana P., José R." or "just you". */
export function withLabel(crew: string[], myNames: string[]): string {
  const mine = new Set(myNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const others = crew.filter((n) => !mine.has(n.trim().toLowerCase()));
  if (others.length === 0) return "just you";
  const short = others.map((n) => {
    const parts = n.trim().split(/\s+/);
    return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
  });
  return `with ${short.length > 3 ? `${short.slice(0, 3).join(", ")} +${short.length - 3}` : short.join(", ")}`;
}

/** Items for one day: open first (events by time, then jobs), done last. */
export function itemsForDay(items: FieldItem[], day: string): { open: FieldItem[]; done: FieldItem[] } {
  const on = items.filter((i) => isOnDay(i, day));
  const order = (a: FieldItem, b: FieldItem) => {
    const at = a.kind === "event" && !a.allDay && a.startsAt ? a.startsAt : "";
    const bt = b.kind === "event" && !b.allDay && b.startsAt ? b.startsAt : "";
    if (at && bt) return at.localeCompare(bt);
    if (at || bt) return at ? 1 : -1; // all-day jobs first, then timed events
    return a.title.localeCompare(b.title);
  };
  return {
    open: on.filter((i) => !i.completed).sort(order),
    done: on.filter((i) => i.completed).sort(order),
  };
}
