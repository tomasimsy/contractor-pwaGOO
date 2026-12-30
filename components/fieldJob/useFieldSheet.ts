"use client";

/**
 * Keeps the job sheet saved. Every change goes to localStorage at once
 * (survives no signal); 1.5s after typing stops, and when the page is
 * left, it saves to the server. If someone else saved in between, the
 * server copy is shown and "Keep my version" puts this phone's copy back.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { SheetConflictError, type fieldJobApi } from "@/lib/fieldJob";
import { parseRates, type Rates } from "@/lib/fieldShorthand";

type Api = ReturnType<typeof fieldJobApi>;
export type SaveState = "idle" | "saving" | "saved" | "local" | "offline" | "conflict" | "error";

interface Local {
  body: string;
  rates: Rates;
  /** The server updated_at this copy was based on. */
  base: string | null;
  dirty: boolean;
}

const key = (id: string) => `field-sheet:${id}`;

function readLocal(id: string): Local | null {
  try {
    const raw = localStorage.getItem(key(id));
    return raw ? (JSON.parse(raw) as Local) : null;
  } catch {
    return null;
  }
}

function writeLocal(id: string, l: Local) {
  try {
    localStorage.setItem(key(id), JSON.stringify(l));
  } catch {
    /* storage full or blocked: the server save still runs */
  }
}

export function useFieldSheet(api: Api, estimateId: string, crewSize: number, enabled: boolean) {
  const [ready, setReady] = useState(false);
  const [body, setBodyState] = useState("");
  const [rates, setRatesState] = useState<Rates>(() => parseRates(null, crewSize));
  const [canEdit, setCanEdit] = useState(false);
  const [estimateNumber, setEstimateNumber] = useState<string | null>(null);
  const [state, setState] = useState<SaveState>("idle");
  const [conflictBy, setConflictBy] = useState<string | null>(null);
  const [serverOnline, setServerOnline] = useState(true);
  const [hasMine, setHasMine] = useState(false);

  const base = useRef<string | null>(null);
  const latest = useRef<Local>({ body: "", rates: parseRates(null, crewSize), base: null, dirty: false });
  const mine = useRef<Local | null>(null); // held while a conflict is shown
  const timer = useRef<number | null>(null);
  const inFlight = useRef(false);
  const pushRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const push = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const cur = latest.current;
    if (!cur.dirty || inFlight.current || !serverOnline) return;
    inFlight.current = true;
    setState("saving");
    try {
      const at = await api.saveSheet(estimateId, cur.body, cur.rates, base.current);
      base.current = at;
      // Only clear dirty if nothing changed while saving.
      const still = latest.current === cur;
      latest.current = { ...latest.current, base: at, dirty: !still };
      writeLocal(estimateId, latest.current);
      setState(still ? "saved" : "saving");
      if (!still) timer.current = window.setTimeout(() => void pushRef.current(), 300);
    } catch (err) {
      if (err instanceof SheetConflictError) {
        mine.current = latest.current;
        setHasMine(true);
        const s = await api.sheet(estimateId).catch(() => null);
        if (s) {
          base.current = s.updatedAt;
          latest.current = { body: s.body, rates: parseRates(s.rates, crewSize), base: s.updatedAt, dirty: false };
          setBodyState(s.body);
          setRatesState(latest.current.rates);
          setConflictBy(s.updatedByName);
        }
        setState("conflict");
      } else {
        setState(navigator.onLine ? "error" : "offline");
      }
    } finally {
      inFlight.current = false;
    }
  }, [api, estimateId, crewSize, serverOnline]);
  useEffect(() => {
    pushRef.current = push;
  }, [push]);

  // Load.
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void (async () => {
      const s = await api.sheet(estimateId).catch(() => null);
      if (!alive) return;
      const local = readLocal(estimateId);
      if (!s) {
        // Database not updated yet: keep the sheet on this phone only.
        setServerOnline(false);
        setCanEdit(true);
        if (local) {
          latest.current = local;
          setBodyState(local.body);
          setRatesState(parseRates(local.rates, crewSize));
        }
        setState(local ? "local" : "idle");
        setReady(true);
        return;
      }
      setEstimateNumber(s.estimateNumber);
      setCanEdit(s.canEdit);
      base.current = s.updatedAt;
      const server: Local = { body: s.body, rates: parseRates(s.rates, crewSize), base: s.updatedAt, dirty: false };
      if (s.canEdit && local?.dirty) {
        if (local.base === s.updatedAt) {
          // Unsent typing from last time: keep it and send it.
          latest.current = local;
          setBodyState(local.body);
          setRatesState(parseRates(local.rates, crewSize));
          setReady(true);
          void push();
          return;
        }
        // Someone saved since this phone's copy: show theirs, offer mine.
        mine.current = local;
        setHasMine(true);
        setConflictBy(s.updatedByName);
        setState("conflict");
      } else {
        setState(s.updatedAt ? "saved" : "idle");
      }
      latest.current = server;
      if (s.canEdit) writeLocal(estimateId, mine.current ? { ...mine.current } : server);
      setBodyState(server.body);
      setRatesState(server.rates);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
    // push is stable enough for a one-time load; crewSize only sets defaults.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, estimateId, enabled]);

  const change = useCallback(
    (next: Partial<Pick<Local, "body" | "rates">>) => {
      latest.current = { ...latest.current, ...next, base: base.current, dirty: true };
      writeLocal(estimateId, latest.current);
      if (next.body !== undefined) setBodyState(next.body);
      if (next.rates) setRatesState(next.rates);
      if (!serverOnline) {
        setState("local");
        return;
      }
      setState((s) => (s === "conflict" ? s : "saving"));
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void push(), 1500);
    },
    [estimateId, push, serverOnline]
  );

  const keepMine = useCallback(() => {
    const m = mine.current;
    mine.current = null;
    setHasMine(false);
    setConflictBy(null);
    if (!m) return;
    change({ body: m.body, rates: parseRates(m.rates, crewSize) });
  }, [change, crewSize]);

  const keepTheirs = useCallback(() => {
    mine.current = null;
    setHasMine(false);
    setConflictBy(null);
    writeLocal(estimateId, latest.current);
    setState("saved");
  }, [estimateId]);

  // Save when leaving the page or the app goes to the background.
  useEffect(() => {
    const flush = () => {
      if (latest.current.dirty) void push();
    };
    const onVis = () => document.visibilityState === "hidden" && flush();
    const onOnline = () => flush();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", onOnline);
      flush();
    };
  }, [push]);

  return {
    ready,
    body,
    rates,
    canEdit,
    estimateNumber,
    state,
    conflict: hasMine,
    conflictBy,
    setBody: (b: string) => change({ body: b }),
    setRates: (r: Rates) => change({ rates: r }),
    keepMine,
    keepTheirs,
    retry: () => void push(),
    /** Saves now. False if the newest typing did not reach the server, or a conflict is open. */
    flush: async () => {
      for (let i = 0; i < 75 && inFlight.current; i++) await new Promise((r) => window.setTimeout(r, 200));
      if (latest.current.dirty) await pushRef.current();
      return !serverOnline || (!latest.current.dirty && !mine.current);
    },
  };
}
