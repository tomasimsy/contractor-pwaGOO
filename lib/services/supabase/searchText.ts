/** Search text made safe for a PostgREST filter: characters that carry
 * meaning in an .or() string or a LIKE pattern are replaced by spaces, so
 * what the user typed can only ever match literally. */
export function searchTerm(raw: string): string {
  return raw.replace(/[,()"\\*%_]/g, " ").replace(/\s+/g, " ").trim();
}
