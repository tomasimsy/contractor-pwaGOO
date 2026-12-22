/**
 * The one date style for screens: "Dec 22, 2026".
 *
 * Takes a stored day ("2026-12-22", read as that day wherever the browser
 * is) or a timestamp (shown as the reader's local day). Anything that isn't
 * a date comes back as it was, so a "—" placeholder survives.
 */
export function displayDate(value: string | Date | null | undefined, empty = "—"): string {
  if (!value) return empty;
  const d = value instanceof Date ? value : new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** The same style with the time, for history and notes: "Dec 22, 2026, 3:04 PM". */
export function displayDateTime(value: string | null | undefined, empty = "—"): string {
  if (!value) return empty;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${displayDate(d)}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}
