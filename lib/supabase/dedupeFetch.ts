/**
 * A fetch that shares identical reads.
 *
 * Several services load the same tables when a page opens. Without this, each
 * one makes its own request for the same data.
 *
 * Normally only reads that are still in flight are shared, so a read made after
 * a write gets fresh data. While a page opens it can also call shareReads(),
 * which reuses answers that have already arrived until that opening is over.
 *
 * Writes always go straight to fetch. Every caller gets its own copy of the
 * response body.
 */
const inFlight = new Map<string, Promise<Response>>();

/** Answers kept while a page opens. Null when nothing is being kept. */
let opening: Map<string, Promise<Response>> | null = null;

/** Database functions that only read, although they are called with POST. */
const READ_FUNCTIONS = ["/rest/v1/rpc/list_company_members"];

/** Longest a page's opening can last. */
const OPENING_MS = 5000;

/**
 * Reuse the answers to identical reads while a page opens. Call it before the
 * page's first read; call the returned function when the page goes away.
 *
 * It ends by itself after 5 seconds, or as soon as anything could change the
 * data: a write, or the user touching a control or pressing a key (some saves
 * go through /api routes, which this file never sees).
 */
export function shareReads(): () => void {
  const mine = new Map<string, Promise<Response>>();
  opening = mine;
  const stop = () => {
    if (opening === mine) opening = null;
    clearTimeout(timer);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
  };
  const timer = setTimeout(stop, OPENING_MS);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  return stop;
}

/** Headers that change the answer to the same URL (who asks, one row or a list, a page of rows). */
const KEY_HEADERS = ["authorization", "accept", "prefer", "range"];

export function dedupeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const url = request ? request.url : input instanceof URL ? input.href : String(input);

  const readFunction =
    method === "POST" && typeof init?.body === "string" && READ_FUNCTIONS.some((path) => url.endsWith(path));
  if (method !== "GET" && !readFunction) {
    if (method !== "HEAD") opening = null;
    return fetch(input, init);
  }

  const headers = new Headers(init?.headers ?? request?.headers);
  const key = [method, url, readFunction ? init?.body : "", ...KEY_HEADERS.map((h) => headers.get(h) ?? "")].join(" ");

  let pending = opening?.get(key) ?? inFlight.get(key);
  if (!pending) {
    pending = fetch(input, init);
    inFlight.set(key, pending);
    const kept = opening;
    kept?.set(key, pending);
    const forget = () => kept?.delete(key);
    pending.then(
      (response) => {
        inFlight.delete(key);
        // A failed read is tried again by the next caller.
        if (!response.ok) forget();
      },
      () => {
        inFlight.delete(key);
        forget();
      }
    );
  }
  return pending.then((response) => response.clone());
}
