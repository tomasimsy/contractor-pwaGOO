/**
 * The last answers of the Estimates and Invoices lists, kept in memory so a
 * list someone already opened shows at once when they come back to it. The
 * page always re-reads it in the background, so this is never the final word.
 *
 * Keys start with the list's name and include the signed-in user. Everything is
 * dropped on sign-out and on a full page load.
 */
const MAX = 40;
const kept = new Map<string, unknown>();

export function readKept<T>(key: string | null): T | undefined {
  return key === null ? undefined : (kept.get(key) as T | undefined);
}

export function keep<T>(key: string, value: T): void {
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > MAX) kept.delete(kept.keys().next().value as string);
}

/** Drops one list's answers after something on the page changed them, or all of them. */
export function forgetKept(list?: "estimates" | "invoices"): void {
  for (const key of [...kept.keys()]) if (!list || key.startsWith(`${list}:`)) kept.delete(key);
}
