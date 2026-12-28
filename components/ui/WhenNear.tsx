"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Renders its children once the reader is close to them, then keeps them. For
 * panels far down a page that load their own data.
 */
export function WhenNear({ children, placeholder }: { children: ReactNode; placeholder: ReactNode }) {
  const [near, setNear] = useState(false);
  const spot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (near || !spot.current) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setNear(true),
      { rootMargin: "400px" }
    );
    observer.observe(spot.current);
    return () => observer.disconnect();
  }, [near]);
  return near ? children : <div ref={spot}>{placeholder}</div>;
}
