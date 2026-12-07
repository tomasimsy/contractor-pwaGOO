// One HTML-escaping helper for every hand-built HTML string (PDFs, emails).
// Escapes the five characters that can break out of element text or a quoted
// attribute. Null / undefined / numbers are accepted so call sites can pass a
// database column straight in.

export function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
