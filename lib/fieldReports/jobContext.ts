/**
 * What the app can tell about a job, so saved wording and "Write it up" fit
 * the roof the agent is on. There is no roof type field, so it is read from
 * the words people typed.
 */
export interface RoofType {
  /** The matching group in lib/savedWording.ts. */
  group: string;
  /** As people say it: "TPO", "metal". */
  label: string;
}

const TYPES: Array<RoofType & { re: RegExp }> = [
  { group: "Single-ply (TPO / PVC)", label: "TPO", re: /\btpo\b/i },
  { group: "Single-ply (TPO / PVC)", label: "PVC membrane", re: /\bpvc\s+(?:roof|membrane)/i },
  { group: "Single-ply (TPO / PVC)", label: "EPDM rubber", re: /\bepdm\b|\brubber roof/i },
  { group: "Built-up roof (BUR)", label: "built-up", re: /\bbur\b|\bbuilt[- ]?up\b|\btar and gravel\b|\bgravel roof/i },
  { group: "Shingle roof and decking", label: "shingle", re: /\bshingles?\b/i },
  { group: "Metal roof", label: "metal", re: /\bmetal (?:roof|panel)|\bstanding seam\b|\br-?panel\b|\bcorrugated\b/i },
];

/**
 * Sources go from most to least telling. The first one that names a single
 * kind of roof wins; one that names two ("shingle and TPO") says nothing.
 */
export function roofTypeOf(sources: Array<string | null | undefined>): RoofType | null {
  for (const s of sources) {
    const hits = TYPES.filter((t) => s && t.re.test(s));
    if (hits.length === 1) return { group: hits[0].group, label: hits[0].label };
  }
  return null;
}

export interface WriteUpContext {
  roof: RoofType | null;
  /** Other defects the agent logged on this job. */
  otherDefects: string[];
  /** The agent's Scope notes, money lines already out. */
  scope: string[];
}

const STREET = new Set("street road drive lane avenue court circle place north south east west highway unit suite building the and llc inc company roofing roof".split(" "));

/**
 * Drops every background line that carries the customer's name, the address, a
 * crew name, a phone number, an email or money, before it goes to the AI.
 */
export function withoutPrivate(lines: string[], known: Array<string | null | undefined>): string[] {
  const names = known
    .flatMap((k) => (k ?? "").toLowerCase().split(/[^a-z0-9]+/))
    .filter((w) => w.length >= 3 && !STREET.has(w));
  return lines.filter((l) => {
    const words = new Set(l.toLowerCase().split(/[^a-z0-9]+/));
    if (names.some((n) => words.has(n))) return false;
    return !/[$@]|\d{3}[-.\s)]*\d{3}[-.\s]*\d{4}|\b(?:price|cost|dollars?)\b/i.test(l);
  });
}

/** Reads the background sent by the page. Anything odd or too long is left out, never an error. */
export function parseContext(raw: unknown, known: Array<string | null | undefined>): WriteUpContext {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown, max: number) =>
    withoutPrivate((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()), known)
      .slice(0, max)
      .map((x) => x.slice(0, 200));
  const label = (r.roof as { label?: unknown } | null | undefined)?.label;
  const roof = TYPES.find((t) => t.label === label);
  return { roof: roof ? { group: roof.group, label: roof.label } : null, otherDefects: list(r.otherDefects, 8), scope: list(r.scope, 10) };
}

const DONE = /\b(?:replaced|resealed|re-?secured|sealed|patched|repaired|fixed|cleared|cleaned|tightened|installed new)\b/i;
const NOT_DONE = /\b(?:needs?|should|must|not|never|isn't|wasn't|be|old|previous(?:ly)?|poorly|badly|wrong(?:ly)?|improper(?:ly)?|incorrect(?:ly)?|if|will|before|recommend(?:ed)?)\b/i;

/** True when the agent's own note says the work is finished ("boot cracked, replaced n sealed"), whichever box it is in. */
export function saysDone(note: string): boolean {
  return DONE.test(note) && !NOT_DONE.test(note);
}
