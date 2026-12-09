"use client";

import { useCallback, useRef } from "react";

/**
 * Lets a list page ignore responses that arrive out of order. Each call to
 * `begin()` starts a request and returns a `isCurrent()` check; once a newer
 * request has begun, the older one's `isCurrent()` is false, so its results
 * are dropped instead of overwriting the page.
 */
export function useLatestRequest(): () => () => boolean {
  const latest = useRef(0);
  return useCallback(() => {
    const id = ++latest.current;
    return () => id === latest.current;
  }, []);
}
